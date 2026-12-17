package com.speechquery.speech_query_backend.service;

import tools.jackson.databind.JsonNode;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

@Service
public class OllamaService {

    // Change to "qwen2.5-coder:7b" for better accuracy on hard joins (needs ~5 GB RAM, slower on CPU).
    private static final String MODEL = "qwen2.5-coder:3b";

    private final RestClient restClient = RestClient.builder()
            .baseUrl("http://localhost:11434")
            .build();

    public Map<String, Object> generateSql(String question, String schema) {
        return generateSql(question, schema, List.of());
    }

    /** examples = remembered {question, sql} pairs that worked before. */
    public Map<String, Object> generateSql(String question, String schema, List<String[]> examples) {
        List<Map<String, String>> messages = new ArrayList<>();
        messages.add(Map.of("role", "system", "content", systemPrompt(schema, examples)));
        messages.add(Map.of("role", "user", "content", question));
        return chat(messages);
    }

    /** Second chance: show the model its failed SQL and the MySQL error. */
    public Map<String, Object> repairSql(String question, String schema, String badSql, String error) {
        List<Map<String, String>> messages = new ArrayList<>();
        messages.add(Map.of("role", "system", "content", systemPrompt(schema, List.of())));
        messages.add(Map.of("role", "user", "content", question));
        messages.add(Map.of("role", "assistant", "content", badSql));
        messages.add(Map.of("role", "user", "content",
                "That query failed in MySQL with this error:\n" + error
                + "\nFix it. Use ONLY tables and columns that exist in the schema above, "
                + "join only through the listed foreign keys, and use fewer joins if possible. Return SQL only."));
        return chat(messages);
    }

    private String systemPrompt(String schema, List<String[]> examples) {
        StringBuilder sb = new StringBuilder("""
                You are a MySQL query generator.
                Return exactly ONE valid MySQL SELECT statement and nothing else (no Markdown, no explanation, no second statement).
                Never use INSERT, UPDATE, DELETE, DROP, ALTER, CREATE or TRUNCATE.
                Use ONLY the tables and columns listed in the schema. Never invent a column.
                If a requested field has no matching column, leave it out.
                Join tables only through the listed foreign keys.
                Prefix every column with its table alias.

                Schema (PK = primary key):
                """);
        sb.append(schema);
        if (!examples.isEmpty()) {
            sb.append("\nVerified examples:\n");
            for (String[] e : examples) {
                sb.append("Q: ").append(e[0]).append("\nSQL: ").append(e[1]).append("\n");
            }
        }
        return sb.toString();
    }

    private Map<String, Object> chat(List<Map<String, String>> messages) {
        Map<String, Object> request = Map.of(
                "model", MODEL,
                "stream", false,
                "keep_alive", "30m",   // keep the model in RAM between questions (much faster)
                "messages", messages,
                "options", Map.of("temperature", 0, "num_predict", 300, "num_ctx", 4096)
        );

        long start = System.nanoTime();
        JsonNode response = restClient.post()
                .uri("/api/chat")
                .contentType(MediaType.APPLICATION_JSON)
                .body(request)
                .retrieve()
                .body(JsonNode.class);
        long ms = (System.nanoTime() - start) / 1_000_000;

        if (response == null || response.path("message").path("content").isMissingNode()) {
            throw new IllegalStateException("Ollama returned an empty response");
        }

        return Map.of(
                "sql", response.path("message").path("content").asText().trim(),
                "inputTokens", response.path("prompt_eval_count").asInt(0),
                "outputTokens", response.path("eval_count").asInt(0),
                "totalDurationMs", ms
        );
    }
}
