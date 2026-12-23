package com.livedotmap.server.service;

import com.livedotmap.server.repository.RateLimitRepository;
import com.livedotmap.server.security.TokenService;
import com.livedotmap.server.web.ApiException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;

@Service
public class RateLimitService {
    private static final int LOGIN_USER_IP_LIMIT = 10;
    private static final int LOGIN_IP_LIMIT = 50;
    private static final Duration LOGIN_WINDOW = Duration.ofMinutes(15);

    private static final int REGISTER_IP_LIMIT = 30;
    private static final Duration REGISTER_WINDOW = Duration.ofHours(1);

    private final RateLimitRepository rateLimitRepository;
    private final Clock clock;

    public RateLimitService(RateLimitRepository rateLimitRepository, Clock clock) {
        this.rateLimitRepository = rateLimitRepository;
        this.clock = clock;
    }

    public void checkLoginAllowed(String usernameLower, String clientIp) {
        Instant now = clock.instant();
        if (rateLimitRepository.isBlocked(loginUserIpKey(usernameLower, clientIp), LOGIN_USER_IP_LIMIT, now)
                || rateLimitRepository.isBlocked(loginIpKey(clientIp), LOGIN_IP_LIMIT, now)) {
            throw tooManyAttempts("尝试次数过多，请稍后再试");
        }
    }

    public void recordLoginFailure(String usernameLower, String clientIp) {
        Instant now = clock.instant();
        Instant expiresAt = now.plus(LOGIN_WINDOW);
        rateLimitRepository.increment(loginUserIpKey(usernameLower, clientIp), now, expiresAt);
        rateLimitRepository.increment(loginIpKey(clientIp), now, expiresAt);
    }

    public void resetLoginUserIp(String usernameLower, String clientIp) {
        rateLimitRepository.reset(loginUserIpKey(usernameLower, clientIp));
    }

    public void consumeRegisterSlot(String clientIp) {
        Instant now = clock.instant();
        boolean allowed = rateLimitRepository.tryConsume(
                registerIpKey(clientIp),
                REGISTER_IP_LIMIT,
                now,
                now.plus(REGISTER_WINDOW)
        );
        if (!allowed) {
            throw tooManyAttempts("注册过于频繁，请稍后再试");
        }
    }

    private static String loginUserIpKey(String usernameLower, String clientIp) {
        return "login_ui:" + TokenService.sha256Hex(usernameLower + "\0" + clientIp);
    }

    private static String loginIpKey(String clientIp) {
        return "login_ip:" + TokenService.sha256Hex(clientIp);
    }

    private static String registerIpKey(String clientIp) {
        return "reg_ip:" + TokenService.sha256Hex(clientIp);
    }

    private static ApiException tooManyAttempts(String message) {
        return new ApiException(HttpStatus.TOO_MANY_REQUESTS, "TOO_MANY_ATTEMPTS", message);
    }
}
