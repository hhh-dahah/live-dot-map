package com.livedotmap.server.controller;

import com.fasterxml.jackson.databind.JsonNode;
import com.livedotmap.server.config.AppProperties;
import com.livedotmap.server.security.AuthenticatedUser;
import com.livedotmap.server.security.ClientIpResolver;
import com.livedotmap.server.security.SessionAuthenticationFilter;
import com.livedotmap.server.security.TokenService;
import com.livedotmap.server.service.AuthService;
import com.livedotmap.server.web.ValidationUtils;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseCookie;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.time.Duration;
import java.util.Map;

@RestController
@RequestMapping(path = "/api/auth", produces = "application/json; charset=utf-8")
public class AuthController {
    private final AuthService authService;
    private final AppProperties appProperties;

    public AuthController(AuthService authService, AppProperties appProperties) {
        this.authService = authService;
        this.appProperties = appProperties;
    }

    @PostMapping("/register")
    public ResponseEntity<Map<String, String>> register(@RequestBody JsonNode body, HttpServletRequest request) {
        String username = ValidationUtils.requireValidUsername(body);
        String password = ValidationUtils.requireValidPasswordForRegister(body);
        String clientIp = ClientIpResolver.getClientIp(request);

        AuthService.AuthResult result = authService.register(username, password, clientIp);
        ResponseCookie cookie = buildSessionCookie(result.sessionToken(), AuthService.SESSION_TTL);

        return ResponseEntity.status(HttpStatus.CREATED)
                .header(HttpHeaders.SET_COOKIE, cookie.toString())
                .body(Map.of("id", result.id(), "username", result.username()));
    }

    @PostMapping("/login")
    public ResponseEntity<Map<String, String>> login(@RequestBody JsonNode body, HttpServletRequest request) {
        ValidationUtils.LoginUsername username = ValidationUtils.requireUsernameForLogin(body);
        String password = ValidationUtils.requirePasswordForLogin(body);
        String clientIp = ClientIpResolver.getClientIp(request);

        AuthService.AuthResult result = authService.login(username, password, clientIp);
        ResponseCookie cookie = buildSessionCookie(result.sessionToken(), AuthService.SESSION_TTL);

        return ResponseEntity.ok()
                .header(HttpHeaders.SET_COOKIE, cookie.toString())
                .body(Map.of("id", result.id(), "username", result.username()));
    }

    @PostMapping("/logout")
    public ResponseEntity<Void> logout(HttpServletRequest request) {
        String rawToken = SessionAuthenticationFilter.extractSessionCookie(request);
        authService.logout(rawToken);
        ResponseCookie clearCookie = buildSessionCookie("", Duration.ZERO);

        return ResponseEntity.noContent()
                .header(HttpHeaders.SET_COOKIE, clearCookie.toString())
                .build();
    }

    @GetMapping("/me")
    public ResponseEntity<Map<String, String>> me(@AuthenticationPrincipal AuthenticatedUser user) {
        return ResponseEntity.ok(Map.of("id", user.id(), "username", user.username()));
    }

    private ResponseCookie buildSessionCookie(String value, Duration maxAge) {
        return ResponseCookie.from(TokenService.SESSION_COOKIE_NAME, value)
                .httpOnly(true)
                .secure(appProperties.isCookieSecure())
                .sameSite("Lax")
                .path("/")
                .maxAge(maxAge)
                .build();
    }
}
