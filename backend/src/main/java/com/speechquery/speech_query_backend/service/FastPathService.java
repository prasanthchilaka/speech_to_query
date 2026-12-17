package com.speechquery.speech_query_backend.service;

import org.springframework.stereotype.Service;

import java.util.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Answers the most common simple questions WITHOUT the AI model (0 tokens, instant, always correct):
 *   "list all products" | "how many customers" | "show the first 5 departments"
 */
@Service
public class FastPathService {

    private static final Pattern TOPN = Pattern.compile(
            "^(?:show|list|display|get|give|view)(?: me)?(?: the| all)?\\s*(?:first|top)\\s+(\\d{1,3})\\s+(.+)$");
    private static final Pattern COUNT = Pattern.compile(
            "^(?:how many|count(?: of)?|number of|total number of)\\s+(.+?)"
                    + "(?:\\s+(?:are there|do we have|do i have|exist|in total|are available|we have|there are|in the database))?$");
    private static final Pattern ALL = Pattern.compile(
            "^(?:show|list|display|get|give|view)(?: me)?(?: all(?: the)?| the)?\\s+(.+)$");

    public Optional<String> tryBuild(String question, Collection<String> tables) {
        String q = question.toLowerCase(Locale.ROOT)
                .replaceAll("\\bplease\\b", " ")
                .replaceAll("[?!.,]+", " ")
                .replaceAll("\\s+", " ")
                .trim();

        Matcher m = TOPN.matcher(q);
        if (m.matches()) {
            int limit = Integer.parseInt(m.group(1));
            return resolve(m.group(2), tables).map(t -> "SELECT * FROM `" + t + "` LIMIT " + limit);
        }
        m = COUNT.matcher(q);
        if (m.matches()) {
            return resolve(m.group(1), tables)
                    .map(t -> "SELECT COUNT(*) AS total_" + t + " FROM `" + t + "`");
        }
        m = ALL.matcher(q);
        if (m.matches()) {
            return resolve(m.group(1), tables).map(t -> "SELECT * FROM `" + t + "` LIMIT 200");
        }
        return Optional.empty();
    }

    private static String stem(String w) {
        if (w.endsWith("ies") && w.length() > 4) return w.substring(0, w.length() - 3) + "y";
        if (w.endsWith("s") && !w.endsWith("ss") && w.length() > 3) return w.substring(0, w.length() - 1);
        return w;
    }

    private static List<String> words(String s) {
        List<String> out = new ArrayList<>();
        for (String w : s.replace('_', ' ').trim().split("\\s+")) {
            if (!w.isEmpty()) out.add(stem(w));
        }
        return out;
    }

    /** Exact table match, or a unique table whose name ends with the phrase ("orders" -> only if one table ends with "order"). */
    private Optional<String> resolve(String phrase, Collection<String> tables) {
        List<String> pw = words(phrase);
        if (pw.isEmpty()) return Optional.empty();
        List<String> suffixHits = new ArrayList<>();
        for (String t : tables) {
            List<String> tw = words(t.toLowerCase(Locale.ROOT));
            if (tw.equals(pw)) return Optional.of(t);
            if (tw.size() > pw.size() && tw.subList(tw.size() - pw.size(), tw.size()).equals(pw)) suffixHits.add(t);
        }
        return suffixHits.size() == 1 ? Optional.of(suffixHits.get(0)) : Optional.empty();
    }
}
