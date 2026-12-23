package com.livedotmap.server.security;

import com.livedotmap.server.web.ApiErrorWriter;
import com.livedotmap.server.web.CachedBodyRequestWrapper;
import com.livedotmap.server.web.ValidationUtils;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.HttpStatus;
import org.springframework.http.InvalidMediaTypeException;
import org.springframework.http.MediaType;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.Set;

/**
 * Enforces the 2.5 MiB body limit while reading (works for chunked requests without Content-Length)
 * and requires Content-Type: application/json when a write request has a body.
 */
public class RequestGuardFilter extends OncePerRequestFilter {
    private static final Set<String> WRITE_METHODS = Set.of("POST", "PUT", "PATCH", "DELETE");
    private static final int READ_CHUNK_SIZE = 8192;

    private final ApiErrorWriter errorWriter;

    public RequestGuardFilter(ApiErrorWriter errorWriter) {
        this.errorWriter = errorWriter;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain filterChain)
            throws ServletException, IOException {
        if (!WRITE_METHODS.contains(request.getMethod().toUpperCase())) {
            filterChain.doFilter(request, response);
            return;
        }

        long declaredLength = request.getContentLengthLong();
        if (declaredLength > ValidationUtils.MAX_REQUEST_BODY_BYTES) {
            errorWriter.write(response, HttpStatus.PAYLOAD_TOO_LARGE, "TOO_LARGE", "请求体超过 2.5 MiB 限制", null, true);
            return;
        }

        byte[] body = readBoundedBody(request.getInputStream(), ValidationUtils.MAX_REQUEST_BODY_BYTES);
        if (body == null) {
            errorWriter.write(response, HttpStatus.PAYLOAD_TOO_LARGE, "TOO_LARGE", "请求体超过 2.5 MiB 限制", null, true);
            return;
        }

        if (body.length > 0 && !isJsonContentType(request.getContentType())) {
            errorWriter.write(response, HttpStatus.UNSUPPORTED_MEDIA_TYPE, "UNSUPPORTED_MEDIA_TYPE",
                    "Content-Type 必须是 application/json");
            return;
        }

        filterChain.doFilter(new CachedBodyRequestWrapper(request, body), response);
    }

    private static byte[] readBoundedBody(InputStream input, int maxBytes) throws IOException {
        ByteArrayOutputStream buffer = new ByteArrayOutputStream();
        byte[] chunk = new byte[READ_CHUNK_SIZE];
        int total = 0;
        int read;
        while ((read = input.read(chunk)) != -1) {
            total += read;
            if (total > maxBytes) {
                return null;
            }
            buffer.write(chunk, 0, read);
        }
        return buffer.toByteArray();
    }

    private static boolean isJsonContentType(String headerValue) {
        if (headerValue == null || headerValue.isBlank()) {
            return false;
        }
        try {
            MediaType mediaType = MediaType.parseMediaType(headerValue);
            return "application".equalsIgnoreCase(mediaType.getType())
                    && "json".equalsIgnoreCase(mediaType.getSubtype());
        } catch (InvalidMediaTypeException ex) {
            return false;
        }
    }
}
