package com.speechquery.speech_query_backend.controller;

import com.speechquery.speech_query_backend.service.FastPathService;
import com.speechquery.speech_query_backend.service.OllamaService;
import com.speechquery.speech_query_backend.service.QueryMemory;
import com.speechquery.speech_query_backend.service.SqlGuard;
import org.springframework.core.NestedExceptionUtils;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.*;

import javax.sql.DataSource;
import java.sql.ResultSetMetaData;
import java.util.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

@RestController
@RequestMapping("/api/query")
@CrossOrigin(origins = "*")
public class QueryController {

    private static final int MAX_ROWS = 200;
    private static final int MAX_ATTEMPTS = 3;
    private static final Pattern SQL_START = Pattern.compile("^\\s*(select|with)\\b", Pattern.CASE_INSENSITIVE);
    private static final Set<String> STOP = Set.of(
            "the", "and", "with", "for", "from", "show", "list", "give", "get", "all", "name", "names",
            "number", "total", "amount", "each", "per", "please", "find", "what", "who", "how", "many",
            "latest", "top", "id", "full", "type");

    private record Schema(Map<String, List<String>> tables, Map<String, List<String>> names, List<String[]> fks) {}

    private final OllamaService ollamaService;
    private final FastPathService fastPath;
    private final QueryMemory memory;
    private final JdbcTemplate metaTemplate;   // schema lookups (no row limit)
    private final JdbcTemplate queryTemplate;  // user queries (row limit + timeout)

    private Schema cachedSchema;
    private long cachedAt;

    public QueryController(OllamaService ollamaService, FastPathService fastPath, QueryMemory memory,
                           JdbcTemplate metaTemplate, DataSource dataSource) {
        this.ollamaService = ollamaService;
        this.fastPath = fastPath;
        this.memory = memory;
        this.metaTemplate = metaTemplate;
        this.queryTemplate = new JdbcTemplate(dataSource);
        this.queryTemplate.setMaxRows(MAX_ROWS);
        this.queryTemplate.setQueryTimeout(10);
    }

    @PostMapping("/generate")
    public Map<String, Object> generateSql(@RequestBody Map<String, String> request) {
        String question = requireQuestion(request);
        Schema schema = schema();
        return ollamaService.generateSql(question, schemaText(schema, relevantTables(question, schema)));
    }

    /**
     * Plain words  -> AI writes SQL -> rows (with automatic repair).
     * Pasted SQL   -> runs directly (read-only), no AI.
     */
    @PostMapping("/run")
    public ResponseEntity<Map<String, Object>> run(@RequestBody Map<String, String> request) {
        String input = requireQuestion(request);
        if (SQL_START.matcher(input).find()) {
            return runDirect(input);
        }
        return runWithAi(input);
    }

    private ResponseEntity<Map<String, Object>> runDirect(String input) {
        long start = System.nanoTime();
        String sql = input.trim();
        try {
            sql = SqlGuard.clean(input);
            Map<String, Object> table = execute(sql);
            Map<String, Object> response = new LinkedHashMap<>();
            response.put("mode", "sql");
            response.put("source", "sql");
            response.put("sql", sql);
            response.putAll(table);
            response.put("rowCount", ((List<?>) table.get("rows")).size());
            response.put("attempts", 1);
            response.put("inputTokens", 0);
            response.put("outputTokens", 0);
            response.put("totalDurationMs", (System.nanoTime() - start) / 1_000_000);
            return ResponseEntity.ok(response);
        } catch (IllegalArgumentException | DataAccessException e) {
            Map<String, Object> body = new LinkedHashMap<>();
            body.put("mode", "sql");
            body.put("error", rootMessage(e));
            body.put("sql", sql);
            return ResponseEntity.status(HttpStatus.UNPROCESSABLE_ENTITY).body(body);
        }
    }

    private ResponseEntity<Map<String, Object>> runWithAi(String question) {
        long start = System.nanoTime();
        Schema schema = schema();

        // 1) Simple question -> built by rules (instant, 0 tokens)
        Optional<String> templated = fastPath.tryBuild(question, schema.names().keySet());
        if (templated.isPresent()) {
            try {
                return ok("template", templated.get(), execute(templated.get()), 1, 0, 0, since(start));
            } catch (DataAccessException ignored) {
                // fall through to the AI
            }
        }

        // 2) Asked before and it worked -> reuse (instant, 0 tokens)
        Optional<String> remembered = memory.get(question);
        if (remembered.isPresent()) {
            try {
                return ok("cache", remembered.get(), execute(remembered.get()), 1, 0, 0, since(start));
            } catch (DataAccessException e) {
                memory.forget(question); // schema changed: stop trusting it
            }
        }

        // 3) AI with a focused schema + remembered examples
        String focused = schemaText(schema, relevantTables(question, schema));
        Map<String, Object> generated = ollamaService.generateSql(question, focused, memory.similar(question, 2));
        int inTokens = (int) generated.get("inputTokens");
        int outTokens = (int) generated.get("outputTokens");

        String lastSql = "";
        String lastError = "";

        for (int attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
            String rawSql = (String) generated.get("sql");
            lastSql = rawSql;
            try {
                String sql = SqlGuard.cleanAi(rawSql);
                lastSql = sql;
                Map<String, Object> table = execute(sql);
                if (!((List<?>) table.get("rows")).isEmpty()) {
                    memory.put(question, sql); // only remember queries that returned data
                }
                return ok("ai", sql, table, attempt, inTokens, outTokens, since(start));
            } catch (IllegalArgumentException | DataAccessException e) {
                lastError = rootMessage(e);
                if (attempt == MAX_ATTEMPTS) break;
                String error = lastError + repairHint(rawSql, lastError, schema);
                String repairSchema = attempt >= 2 ? schemaText(schema, null) : focused;
                generated = ollamaService.repairSql(question, repairSchema, rawSql, error);
                inTokens += (int) generated.get("inputTokens");
                outTokens += (int) generated.get("outputTokens");
            }
        }

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("mode", "ai");
        body.put("error", "Could not build a working query after " + MAX_ATTEMPTS
                + " tries. Last problem: " + lastError
                + ". Try a simpler sentence (one or two tables), or paste your own SQL to run it directly.");
        body.put("sql", lastSql);
        return ResponseEntity.status(HttpStatus.UNPROCESSABLE_ENTITY).body(body);
    }

    private ResponseEntity<Map<String, Object>> ok(String source, String sql, Map<String, Object> table,
                                                   int attempts, int inTokens, int outTokens, long ms) {
        Map<String, Object> response = new LinkedHashMap<>();
        response.put("mode", "ai");
        response.put("source", source);
        response.put("sql", sql);
        response.putAll(table);
        response.put("rowCount", ((List<?>) table.get("rows")).size());
        response.put("attempts", attempts);
        response.put("inputTokens", inTokens);
        response.put("outputTokens", outTokens);
        response.put("totalDurationMs", ms);
        return ResponseEntity.ok(response);
    }

    private static long since(long startNanos) {
        return (System.nanoTime() - startNanos) / 1_000_000;
    }

    /** Schema is cached for 60 s so each question does not re-read information_schema. */
    private synchronized Schema schema() {
        if (cachedSchema == null || System.currentTimeMillis() - cachedAt > 60_000) {
            cachedSchema = loadSchema();
            cachedAt = System.currentTimeMillis();
        }
        return cachedSchema;
    }

    private Map<String, Object> execute(String sql) {
        return queryTemplate.query(sql, rs -> {
            ResultSetMetaData meta = rs.getMetaData();
            int n = meta.getColumnCount();
            List<String> columns = new ArrayList<>();
            for (int i = 1; i <= n; i++) columns.add(meta.getColumnLabel(i));
            List<List<Object>> rows = new ArrayList<>();
            while (rs.next()) {
                List<Object> row = new ArrayList<>();
                for (int i = 1; i <= n; i++) {
                    Object v = rs.getObject(i);
                    row.add(v == null || v instanceof Number || v instanceof Boolean ? v : v.toString());
                }
                rows.add(row);
            }
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("columns", columns);
            out.put("rows", rows);
            return out;
        });
    }

    // ---------------- schema helpers ----------------

    private Schema loadSchema() {
        List<Map<String, Object>> cols = metaTemplate.queryForList("""
                SELECT TABLE_NAME, COLUMN_NAME, DATA_TYPE, COLUMN_KEY
                FROM information_schema.columns
                WHERE TABLE_SCHEMA = DATABASE()
                ORDER BY TABLE_NAME, ORDINAL_POSITION
                """);
        Map<String, List<String>> tables = new LinkedHashMap<>();
        Map<String, List<String>> names = new LinkedHashMap<>();
        for (Map<String, Object> c : cols) {
            String t = String.valueOf(c.get("TABLE_NAME"));
            String col = String.valueOf(c.get("COLUMN_NAME"));
            String pk = "PRI".equals(c.get("COLUMN_KEY")) ? " PK" : "";
            tables.computeIfAbsent(t, k -> new ArrayList<>()).add(col + " " + c.get("DATA_TYPE") + pk);
            names.computeIfAbsent(t, k -> new ArrayList<>()).add(col);
        }

        List<String[]> fks = new ArrayList<>();
        for (Map<String, Object> f : metaTemplate.queryForList("""
                SELECT TABLE_NAME, COLUMN_NAME, REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME
                FROM information_schema.key_column_usage
                WHERE TABLE_SCHEMA = DATABASE() AND REFERENCED_TABLE_NAME IS NOT NULL
                ORDER BY TABLE_NAME
                """)) {
            fks.add(new String[]{String.valueOf(f.get("TABLE_NAME")), String.valueOf(f.get("COLUMN_NAME")),
                    String.valueOf(f.get("REFERENCED_TABLE_NAME")), String.valueOf(f.get("REFERENCED_COLUMN_NAME"))});
        }
        return new Schema(tables, names, fks);
    }

    /** only == null -> whole schema. */
    private String schemaText(Schema s, Collection<String> only) {
        StringBuilder sb = new StringBuilder();
        s.tables().forEach((t, cols) -> {
            if (only == null || only.contains(t)) {
                sb.append(t).append('(').append(String.join(", ", cols)).append(")\n");
            }
        });
        sb.append("\nForeign keys:\n");
        for (String[] f : s.fks()) {
            if (only == null || (only.contains(f[0]) && only.contains(f[2]))) {
                sb.append(f[0]).append('.').append(f[1]).append(" -> ").append(f[2]).append('.').append(f[3]).append('\n');
            }
        }
        return sb.toString();
    }

    private static String stem(String w) {
        if (w.endsWith("ies") && w.length() > 4) return w.substring(0, w.length() - 3) + "y";
        if (w.endsWith("s") && !w.endsWith("ss") && w.length() > 3) return w.substring(0, w.length() - 1);
        return w;
    }

    /** Picks the few tables the question talks about (+ their parent tables). null = use everything. */
    private Set<String> relevantTables(String question, Schema schema) {
        Set<String> q = new HashSet<>();
        for (String w : question.toLowerCase().split("[^a-z0-9]+")) {
            if (w.length() >= 3 && !STOP.contains(w)) q.add(stem(w));
        }
        Map<String, Integer> score = new HashMap<>();
        for (Map.Entry<String, List<String>> e : schema.names().entrySet()) {
            int sc = 0;
            for (String part : e.getKey().toLowerCase().split("_")) {
                if (q.contains(stem(part))) sc += 3;
            }
            for (String col : e.getValue()) {
                for (String part : col.toLowerCase().split("_")) {
                    String st = stem(part);
                    if (!STOP.contains(st) && q.contains(st)) sc += 1;
                }
            }
            if (sc > 0) score.put(e.getKey(), sc);
        }
        List<String> ranked = new ArrayList<>(score.keySet());
        ranked.sort((a, b) -> score.get(b) - score.get(a));

        Set<String> picked = new LinkedHashSet<>();
        for (String t : ranked) {
            if (score.get(t) >= 3 && picked.size() < 6) picked.add(t);
        }
        if (picked.isEmpty()) {
            for (String t : ranked) {
                if (score.get(t) >= 2 && picked.size() < 3) picked.add(t);
            }
        }
        if (picked.isEmpty()) return null;

        for (String[] f : schema.fks()) {
            if (picked.contains(f[0]) && picked.size() < 9) picked.add(f[2]);
        }
        return picked;
    }

    /** For "Unknown column 'p.sku'" tell the model which columns table p really has. */
    private String repairHint(String sql, String error, Schema schema) {
        Matcher m = Pattern.compile("Unknown column '(\\w+)\\.(\\w+)'").matcher(error);
        if (m.find()) {
            String alias = m.group(1);
            Matcher a = Pattern.compile("(?i)\\b(?:from|join)\\s+`?(\\w+)`?(?:\\s+(?:as\\s+)?`?(\\w+)`?)?").matcher(sql);
            while (a.find()) {
                String table = a.group(1);
                String al = a.group(2);
                if (alias.equalsIgnoreCase(al) || alias.equalsIgnoreCase(table)) {
                    List<String> cols = schema.names().get(table);
                    if (cols != null) {
                        return "\nColumn " + alias + "." + m.group(2) + " does not exist. Table " + table
                                + " has ONLY these columns: " + String.join(", ", cols) + ".";
                    }
                }
            }
        }
        if (error.toLowerCase().contains("doesn't exist")) {
            return "\nExisting tables: " + String.join(", ", schema.names().keySet()) + ".";
        }
        return "";
    }

    private String requireQuestion(Map<String, String> request) {
        String q = request.get("question");
        if (q == null || q.isBlank()) throw new IllegalArgumentException("Question is required");
        return q;
    }

    private String rootMessage(Exception e) {
        Throwable root = NestedExceptionUtils.getMostSpecificCause(e);
        return String.valueOf(root.getMessage());
    }

    @ExceptionHandler(Exception.class)
    public ResponseEntity<Map<String, String>> handle(Exception e) {
        HttpStatus status = e instanceof IllegalArgumentException ? HttpStatus.BAD_REQUEST : HttpStatus.INTERNAL_SERVER_ERROR;
        return ResponseEntity.status(status).body(Map.of("error", String.valueOf(e.getMessage())));
    }
}
