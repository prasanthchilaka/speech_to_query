package com.speechquery.speech_query_backend.service;

import org.springframework.stereotype.Service;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Remembers questions that produced a working query (saved in query-memory.tsv next to the app).
 *  - same question again  -> instant, 0 tokens
 *  - similar new question -> remembered pairs are shown to the model as examples (better accuracy)
 */
@Service
public class QueryMemory {

    private final Map<String, String> sqlByKey = new ConcurrentHashMap<>();
    private final Map<String, String> questionByKey = new ConcurrentHashMap<>();
    private final Path file = Path.of("query-memory.tsv");

    public QueryMemory() {
        try {
            if (Files.exists(file)) {
                for (String line : Files.readAllLines(file, StandardCharsets.UTF_8)) {
                    String[] p = line.split("\t", 2);
                    if (p.length == 2 && !p[0].isBlank() && !p[1].isBlank()) {
                        sqlByKey.put(key(p[0]), p[1]);
                        questionByKey.put(key(p[0]), p[0]);
                    }
                }
            }
        } catch (IOException ignored) {
            // memory is optional
        }
    }

    static String key(String q) {
        return q.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]+", " ").trim();
    }

    public Optional<String> get(String question) {
        return Optional.ofNullable(sqlByKey.get(key(question)));
    }

    public void put(String question, String sql) {
        String k = key(question);
        String flat = sql.replaceAll("\\s+", " ").trim();
        if (k.isEmpty() || flat.equals(sqlByKey.get(k))) return;
        sqlByKey.put(k, flat);
        questionByKey.put(k, question.replaceAll("[\\t\\r\\n]+", " ").trim());
        persist();
    }

    public void forget(String question) {
        String k = key(question);
        if (sqlByKey.remove(k) != null) {
            questionByKey.remove(k);
            persist();
        }
    }

    /** Up to n remembered {question, sql} pairs most similar to this question. */
    public List<String[]> similar(String question, int n) {
        Set<String> a = tokens(question);
        List<Map.Entry<String, Double>> scored = new ArrayList<>();
        for (String k : sqlByKey.keySet()) {
            Set<String> b = tokens(k);
            Set<String> inter = new HashSet<>(a);
            inter.retainAll(b);
            Set<String> union = new HashSet<>(a);
            union.addAll(b);
            double sim = union.isEmpty() ? 0 : (double) inter.size() / union.size();
            if (sim >= 0.34) scored.add(Map.entry(k, sim));
        }
        scored.sort((x, y) -> Double.compare(y.getValue(), x.getValue()));
        List<String[]> out = new ArrayList<>();
        for (int i = 0; i < Math.min(n, scored.size()); i++) {
            String k = scored.get(i).getKey();
            out.add(new String[]{questionByKey.getOrDefault(k, k), sqlByKey.get(k)});
        }
        return out;
    }

    private static Set<String> tokens(String s) {
        Set<String> t = new HashSet<>();
        for (String w : key(s).split(" ")) {
            if (w.length() >= 3) t.add(w.endsWith("s") && w.length() > 3 ? w.substring(0, w.length() - 1) : w);
        }
        return t;
    }

    private synchronized void persist() {
        List<String> lines = new ArrayList<>();
        sqlByKey.forEach((k, sql) -> lines.add(questionByKey.getOrDefault(k, k) + "\t" + sql));
        try {
            Files.write(file, lines, StandardCharsets.UTF_8);
        } catch (IOException ignored) {
            // memory is optional
        }
    }
}
