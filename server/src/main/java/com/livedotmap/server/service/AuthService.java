package com.livedotmap.server.service;

import com.livedotmap.server.repository.SessionRepository;
import com.livedotmap.server.repository.UserRepository;
import com.livedotmap.server.security.TokenService;
import com.livedotmap.server.web.ApiException;
import com.livedotmap.server.web.ValidationUtils.LoginUsername;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Locale;
import java.util.Optional;
import java.util.UUID;

@Service
public class AuthService {
    public static final Duration SESSION_TTL = Duration.ofDays(30);

    private final UserRepository userRepository;
    private final SessionRepository sessionRepository;
    private final RateLimitService rateLimitService;
    private final PasswordEncoder passwordEncoder;
    private final Clock clock;
    private final String dummyHash;

    public AuthService(UserRepository userRepository,
                       SessionRepository sessionRepository,
                       RateLimitService rateLimitService,
                       PasswordEncoder passwordEncoder,
                       Clock clock) {
        this.userRepository = userRepository;
        this.sessionRepository = sessionRepository;
        this.rateLimitService = rateLimitService;
        this.passwordEncoder = passwordEncoder;
        this.clock = clock;
        this.dummyHash = passwordEncoder.encode("placeholder-value-for-constant-work");
    }

    public AuthResult register(String username, String password, String clientIp) {
        rateLimitService.consumeRegisterSlot(clientIp);

        String userId = UUID.randomUUID().toString();
        String usernameLower = username.toLowerCase(Locale.ROOT);
        String passwordHash = passwordEncoder.encode(password);
        Instant now = clock.instant();

        try {
            userRepository.insert(userId, username, usernameLower, passwordHash, now);
        } catch (DuplicateKeyException ex) {
            throw new ApiException(HttpStatus.CONFLICT, "USERNAME_TAKEN", "该用户名已被注册");
        }

        String rawToken = createSession(userId, now);
        return new AuthResult(userId, username, rawToken);
    }

    public AuthResult login(LoginUsername username, String password, String clientIp) {
        String usernameLower = username.stripped().toLowerCase(Locale.ROOT);
        RateLimitService.LoginAttemptPermit permit = rateLimitService.acquireLoginSlot(usernameLower, clientIp);

        Optional<UserRepository.UserRecord> userOpt;
        boolean matched;
        try {
            userOpt = username.hadSurroundingWhitespace()
                    ? Optional.empty()
                    : userRepository.findByUsernameLower(usernameLower);
            String hashToVerify = userOpt.map(UserRepository.UserRecord::passwordHash).orElse(dummyHash);
            matched = passwordEncoder.matches(password, hashToVerify);
        } catch (RuntimeException ex) {
            rateLimitService.refundLoginPermit(permit);
            throw ex;
        }

        if (userOpt.isEmpty() || !matched) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "BAD_CREDENTIALS", "用户名或密码错误");
        }

        UserRepository.UserRecord user = userOpt.get();
        rateLimitService.releaseLoginOnSuccess(usernameLower, clientIp, permit);
        String rawToken = createSession(user.id(), clock.instant());
        return new AuthResult(user.id(), user.username(), rawToken);
    }

    public void logout(String rawToken) {
        if (rawToken == null || rawToken.isBlank()) {
            return;
        }
        sessionRepository.deleteByTokenHash(TokenService.sha256Hex(rawToken));
    }

    private String createSession(String userId, Instant now) {
        String rawToken = TokenService.generateRawToken();
        String tokenHash = TokenService.sha256Hex(rawToken);
        sessionRepository.insert(tokenHash, userId, now, now.plus(SESSION_TTL));
        return rawToken;
    }

    public record AuthResult(String id, String username, String sessionToken) {
    }
}
