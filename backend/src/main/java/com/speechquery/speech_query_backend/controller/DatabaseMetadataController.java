
package com.speechquery.speech_query_backend.controller;

import java.util.List;
import java.util.Map;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/db")
public class DatabaseMetadataController {

    private final JdbcTemplate jdbcTemplate;

    public DatabaseMetadataController(JdbcTemplate jdbcTemplate) {
        this.jdbcTemplate = jdbcTemplate;
    }

    @GetMapping("/tables")
    public List<Map<String, Object>> getTables() {
        return jdbcTemplate.queryForList("""
            SELECT TABLE_NAME AS table_name
            FROM information_schema.tables
            WHERE TABLE_SCHEMA = DATABASE()
            AND TABLE_TYPE = 'BASE TABLE'
            ORDER BY TABLE_NAME
        """);
    }

    @GetMapping("/columns")
    public List<Map<String, Object>> getColumns() {
        return jdbcTemplate.queryForList("""
            SELECT
                TABLE_NAME AS table_name,
                COLUMN_NAME AS column_name,
                DATA_TYPE AS data_type,
                IS_NULLABLE AS is_nullable,
                COLUMN_KEY AS column_key
            FROM information_schema.columns
            WHERE TABLE_SCHEMA = DATABASE()
            ORDER BY TABLE_NAME, ORDINAL_POSITION
        """);
    }

    @GetMapping("/sales-orders")
    public List<Map<String, Object>> getSalesOrders(
            @RequestParam(defaultValue = "20") int limit) {

        int safeLimit = Math.max(1, Math.min(limit, 100));

        String sql = """
            SELECT
                so.order_no AS sales_order_no,
                c.name AS customer_name,
                CONCAT_WS(' ', e.first_name, e.last_name) AS sales_rep,
                so.order_date,
                so.status,
                so.total_amount
            FROM sales_order so
            INNER JOIN customer c
                ON so.customer_id = c.id
            LEFT JOIN employee e
                ON so.sales_rep_id = e.id
            ORDER BY so.order_date DESC
            LIMIT ?
            """;

        return jdbcTemplate.queryForList(sql, safeLimit);
    }
}
