package com.livedotmap.server.web;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Map;

@Component
public class ApiErrorWriter {
    private static final String JSON_UTF8 = MediaType.APPLICATION_JSON_VALUE + "; charset=utf-8";
    private final ObjectMapper objectMapper;

    public ApiErrorWriter(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
    }

    public Map<String, Object> buildBody(String code, String message, Integer currentVersion) {
        Map<String, Object> error = new LinkedHashMap<>();
        error.put("code", code);
        error.put("message", message);

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("error", error);
        if (currentVersion != null) {
            body.put("currentVersion", currentVersion);
        }
        return body;
    }

    public void write(HttpServletResponse response, HttpStatus status, String code, String message) throws IOException {
        write(response, status, code, message, null, false);
    }

    public void write(HttpServletResponse response, HttpStatus status, String code, String message,
                      Integer currentVersion, boolean closeConnection) throws IOException {
        if (response.isCommitted()) {
            return;
        }
        response.resetBuffer();
        response.setStatus(status.value());
        response.setHeader(HttpHeaders.CACHE_CONTROL, "no-store");
        response.setContentType(JSON_UTF8);
        response.setCharacterEncoding(StandardCharsets.UTF_8.name());
        if (closeConnection) {
            response.setHeader(HttpHeaders.CONNECTION, "close");
        }
        byte[] json = objectMapper.writeValueAsBytes(buildBody(code, message, currentVersion));
        response.setContentLength(json.length);
        response.getOutputStream().write(json);
        response.getOutputStream().flush();
    }
}
