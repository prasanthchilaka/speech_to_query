package com.speechquery.speech_query_backend.controller;

import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.web.bind.annotation.CrossOrigin;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.client.RestClient;

import javax.sql.DataSource;
import java.net.http.HttpClient;
import java.sql.Connection;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.Map;

/** Small status endpoint for the footer of the UI: database name + is Whisper running? */
@RestController
@RequestMapping("/api")
@CrossOrigin(origins = "*")
public class InfoController {

    private final DataSource dataSource;
    private final RestClient whisper;

    public InfoController(DataSource dataSource) {
        this.dataSource = dataSource;
        JdkClientHttpRequestFactory factory = new JdkClientHttpRequestFactory(
                HttpClient.newBuilder().connectTimeout(Duration.ofMillis(800)).build());
        factory.setReadTimeout(Duration.ofMillis(1500));
        this.whisper = RestClient.builder().baseUrl("http://127.0.0.1:9000").requestFactory(factory).build();
    }

    @GetMapping("/info")
    public Map<String, Object> info() {
        Map<String, Object> out = new LinkedHashMap<>();
        try (Connection c = dataSource.getConnection()) {
            out.put("product", c.getMetaData().getDatabaseProductName());
            out.put("database", c.getCatalog());
        } catch (Exception e) {
            out.put("product", "MySQL");
            out.put("database", "");
        }
        Map<String, Object> w = new LinkedHashMap<>();
        try {
            Map<?, ?> health = whisper.get().uri("/health").retrieve().body(Map.class);
            w.put("up", true);
            w.put("model", health == null ? "" : String.valueOf(health.get("model")));
        } catch (Exception e) {
            w.put("up", false);
        }
        out.put("whisper", w);
        return out;
    }
}
