package com.speechquery.speech_query_backend.service;

import java.util.regex.Pattern;

/** Cleans model output and allows only a single read-only SELECT. */
public final class SqlGuard {

    private static final Pattern FORBIDDEN = Pattern.compile(
            "\\b(insert|update|delete|drop|alter|create|truncate|grant|revoke|replace|call|exec|into\\s+outfile|load_file|sleep)\\b",
            Pattern.CASE_INSENSITIVE);

    private SqlGuard() {}

    /** For AI output: if the model returns several statements, keep only the first one. */
    public static String cleanAi(String raw) {
        String s = raw == null ? "" : raw.trim();
        s = s.replaceAll("(?s)^```[a-zA-Z]*\\s*", "").replaceAll("(?s)\\s*```$", "").trim();
        int semi = s.indexOf(';');
        if (semi > 0) {
            s = s.substring(0, semi);
        }
        return clean(s);
    }

    public static String clean(String raw) {
        String sql = raw == null ? "" : raw.trim();
        sql = sql.replaceAll("(?s)^```[a-zA-Z]*\\s*", "").replaceAll("(?s)\\s*```$", "").trim();
        while (sql.endsWith(";")) {
            sql = sql.substring(0, sql.length() - 1).trim();
        }
        String lower = sql.toLowerCase();
        if (!(lower.startsWith("select") || lower.startsWith("with"))) {
            throw new IllegalArgumentException("Only SELECT queries are allowed. Model returned: " + sql);
        }
        if (sql.contains(";") || FORBIDDEN.matcher(sql).find()) {
            throw new IllegalArgumentException("The generated query was blocked for safety.");
        }
        return sql;
    }
}
