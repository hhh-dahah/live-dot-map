package com.livedotmap.server.web;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.json.JsonWriteFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.http.HttpStatus;

import java.nio.charset.StandardCharsets;
import java.util.regex.Pattern;

public final class ValidationUtils {
    public static final int MAX_REQUEST_BODY_BYTES = 2_621_440; // 2.5 MiB
    public static final int MAX_DOCUMENT_BYTES = 2_097_152;     // 2 MiB
    public static final int MAX_MAPS_PER_USER = 50;

    private static final Pattern USERNAME_PATTERN = Pattern.compile("^[\\p{IsHan}A-Za-z0-9_]+$");

    private ValidationUtils() {
    }

    public static void requireObjectBody(JsonNode body) {
        if (body == null || !body.isObject()) {
            throw invalidInput("请求体必须是 JSON 对象");
        }
    }

    public static String requireValidUsername(JsonNode body) {
        requireObjectBody(body);
        JsonNode node = body.get("username");
        if (node == null || !node.isTextual()) {
            throw invalidInput("用户名格式不正确");
        }
        String username = node.asText();
        int len = username.codePointCount(0, username.length());
        if (len < 3 || len > 20 || !USERNAME_PATTERN.matcher(username).matches()) {
            throw invalidInput("用户名需为 3–20 个字符，仅支持中文、英文字母、数字和下划线");
        }
        return username;
    }

    public static String requireValidPasswordForRegister(JsonNode body) {
        requireObjectBody(body);
        JsonNode node = body.get("password");
        if (node == null || !node.isTextual()) {
            throw invalidInput("密码格式不正确");
        }
        String password = node.asText();
        int len = password.codePointCount(0, password.length());
        int utf8Bytes = password.getBytes(StandardCharsets.UTF_8).length;
        if (len < 8) {
            throw invalidInput("密码至少需要 8 个字符");
        }
        if (utf8Bytes > 72) {
            throw invalidInput("密码 UTF-8 编码不能超过 72 字节");
        }
        return password;
    }

    public static LoginUsername requireUsernameForLogin(JsonNode body) {
        requireObjectBody(body);
        JsonNode node = body.get("username");
        if (node == null || !node.isTextual()) {
            throw invalidInput("请输入用户名");
        }
        String username = node.asText();
        if (username.isBlank() || username.length() > 100) {
            throw invalidInput("请输入用户名");
        }
        String stripped = username.strip();
        return new LoginUsername(stripped, !username.equals(stripped));
    }

    public static String requirePasswordForLogin(JsonNode body) {
        requireObjectBody(body);
        JsonNode node = body.get("password");
        if (node == null || !node.isTextual()) {
            throw invalidInput("请输入密码");
        }
        String password = node.asText();
        if (password.isEmpty()) {
            throw invalidInput("请输入密码");
        }
        if (password.getBytes(StandardCharsets.UTF_8).length > 72) {
            throw invalidInput("密码长度超出限制");
        }
        return password;
    }

    public static String requireValidTitle(JsonNode body) {
        requireObjectBody(body);
        JsonNode node = body.get("title");
        if (node == null || !node.isTextual()) {
            throw invalidInput("标题格式不正确");
        }
        String title = node.asText().trim();
        int len = title.codePointCount(0, title.length());
        if (len < 1 || len > 80) {
            throw invalidInput("标题去首尾空格后需为 1–80 个字符");
        }
        return title;
    }

    public static int requireValidBaseVersion(JsonNode body) {
        requireObjectBody(body);
        JsonNode node = body.get("baseVersion");
        if (node == null || !node.isIntegralNumber() || !node.canConvertToInt()) {
            throw invalidInput("baseVersion 必须是正整数");
        }
        int version = node.intValue();
        if (version < 1) {
            throw invalidInput("baseVersion 必须是正整数");
        }
        return version;
    }

    public static SerializedDocument requireValidDocument(JsonNode body, ObjectMapper objectMapper) {
        requireObjectBody(body);
        JsonNode docNode = body.get("document");
        if (docNode == null || !docNode.isObject()) {
            throw invalidInput("document 必须是 JSON 对象");
        }
        byte[] bytes;
        try {
            bytes = objectMapper.writer()
                    .with(JsonWriteFeature.COMBINE_UNICODE_SURROGATES_IN_UTF8)
                    .writeValueAsBytes(docNode);
        } catch (JsonProcessingException ex) {
            throw invalidInput("document 无法序列化为 JSON");
        }
        if (bytes.length > MAX_DOCUMENT_BYTES) {
            throw new ApiException(HttpStatus.PAYLOAD_TOO_LARGE, "TOO_LARGE", "地图正文超过 2 MiB 限制");
        }
        return new SerializedDocument(new String(bytes, StandardCharsets.UTF_8), bytes.length);
    }

    public static ApiException invalidInput(String message) {
        return new ApiException(HttpStatus.BAD_REQUEST, "INVALID_INPUT", message);
    }

    public record LoginUsername(String stripped, boolean hadSurroundingWhitespace) {
    }

    public record SerializedDocument(String json, int sizeBytes) {
    }
}
