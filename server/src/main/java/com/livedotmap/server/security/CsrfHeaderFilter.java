package com.livedotmap.server.security;

import com.livedotmap.server.web.ApiErrorWriter;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.HttpStatus;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;

/**
 * Requires X-LDM-Request: 1 on all non-GET requests to block cross-site requests.
 */
public class CsrfHeaderFilter extends OncePerRequestFilter {
    public static final String HEADER_LDM_REQUEST = "X-LDM-Request";

    private final ApiErrorWriter errorWriter;

    public CsrfHeaderFilter(ApiErrorWriter errorWriter) {
        this.errorWriter = errorWriter;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain filterChain)
            throws ServletException, IOException {
        if (!"GET".equalsIgnoreCase(request.getMethod())) {
            String header = request.getHeader(HEADER_LDM_REQUEST);
            if (!"1".equals(header)) {
                errorWriter.write(response, HttpStatus.FORBIDDEN, "CSRF_REJECTED", "缺少有效的请求校验头");
                return;
            }
        }
        filterChain.doFilter(request, response);
    }
}
