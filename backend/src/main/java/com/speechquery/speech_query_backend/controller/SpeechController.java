package com.speechquery.speech_query_backend.controller;

import org.springframework.core.ParameterizedTypeReference;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClient;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.util.List;
import java.util.Map;

/** Receives recorded audio from the browser and sends it to the local Whisper service. */
@RestController
@RequestMapping("/api/speech")
@CrossOrigin(origins = "*")
public class SpeechController {

    private final RestClient whisper = RestClient.builder()
            .baseUrl("http://127.0.0.1:9000")
            .build();
    private final JdbcTemplate jdbc;

    private volatile String vocab = "";
    private volatile long vocabAt = 0;

    public SpeechController(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @PostMapping(value = "/transcribe", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public Map<String, Object> transcribe(
            @RequestParam("audio") MultipartFile audio,
            @RequestParam(value = "language", required = false) String language,
            @RequestParam(value = "translate", required = false, defaultValue = "false") boolean translate) throws IOException {

        if (audio.isEmpty()) {
            throw new IllegalArgumentException("No audio received");
        }

        String filename = audio.getOriginalFilename() == null ? "speech.wav" : audio.getOriginalFilename();
        ByteArrayResource file = new ByteArrayResource(audio.getBytes()) {
            @Override
            public String getFilename() {
                return filename;
            }
        };

        MultiValueMap<String, Object> body = new LinkedMultiValueMap<>();
        body.add("audio", file);
        if (language != null && !language.isBlank() && !"auto".equalsIgnoreCase(language)) {
            body.add("language", language);
        }
        body.add("translate", String.valueOf(translate));
        String hint = vocabulary();
        if (!hint.isBlank()) {
            body.add("prompt", hint);
        }

        return whisper.post()
                .uri("/transcribe")
                .contentType(MediaType.MULTIPART_FORM_DATA)
                .body(body)
                .retrieve()
                .body(new ParameterizedTypeReference<Map<String, Object>>() {});
    }

    /** Your table + column names, so Whisper spells "sales order", "supplier product" etc. correctly. */
    private String vocabulary() {
        long now = System.currentTimeMillis();
        if (!vocab.isEmpty() && now - vocabAt < 300_000) {
            return vocab;
        }
        try {
            List<String> tables = jdbc.queryForList(
                    "SELECT TABLE_NAME FROM information_schema.tables WHERE TABLE_SCHEMA = DATABASE() ORDER BY TABLE_NAME",
                    String.class);
            List<String> cols = jdbc.queryForList(
                    "SELECT COLUMN_NAME FROM information_schema.columns WHERE TABLE_SCHEMA = DATABASE() "
                            + "GROUP BY COLUMN_NAME ORDER BY COUNT(*) DESC, COLUMN_NAME LIMIT 30",
                    String.class);
            StringBuilder sb = new StringBuilder("Database questions about: ");
            sb.append(String.join(", ", tables.stream().map(t -> t.replace('_', ' ')).toList()));
            sb.append(". Fields: ");
            sb.append(String.join(", ", cols.stream().map(c -> c.replace('_', ' ')).toList())).append('.');
            vocab = sb.length() > 700 ? sb.substring(0, 700) : sb.toString();
            vocabAt = now;
        } catch (Exception e) {
            vocab = "";
        }
        return vocab;
    }

    @ExceptionHandler(ResourceAccessException.class)
    public ResponseEntity<Map<String, String>> whisperDown(ResourceAccessException e) {
        return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                .body(Map.of("error", "Whisper service is not running on port 9000. Start it first."));
    }

    @ExceptionHandler(Exception.class)
    public ResponseEntity<Map<String, String>> handle(Exception e) {
        HttpStatus status = e instanceof IllegalArgumentException ? HttpStatus.BAD_REQUEST : HttpStatus.INTERNAL_SERVER_ERROR;
        return ResponseEntity.status(status).body(Map.of("error", String.valueOf(e.getMessage())));
    }
}
