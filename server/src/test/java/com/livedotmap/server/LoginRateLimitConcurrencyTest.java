package com.livedotmap.server;

import com.livedotmap.server.repository.RateLimitRepository;
import com.livedotmap.server.security.TokenService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;

import java.net.http.HttpResponse;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;

@Import(LoginRateLimitConcurrencyTest.CountingPasswordEncoderConfig.class)
class LoginRateLimitConcurrencyTest extends IntegrationTestBase {

    @TestConfiguration
    static class CountingPasswordEncoderConfig {
        @Bean
        @Primary
        CountingPasswordEncoder countingPasswordEncoder() {
            return new CountingPasswordEncoder(new BCryptPasswordEncoder(10));
        }
    }

    static class CountingPasswordEncoder implements PasswordEncoder {
        private final PasswordEncoder delegate;
        private final AtomicInteger matchCalls = new AtomicInteger();
        private volatile VerificationGate gate;

        record VerificationGate(String password, CountDownLatch entered, CountDownLatch resume) {
            VerificationGate(String password) {
                this(password, new CountDownLatch(1), new CountDownLatch(1));
            }
        }

        CountingPasswordEncoder(PasswordEncoder delegate) {
            this.delegate = delegate;
        }

        @Override
        public String encode(CharSequence rawPassword) {
            return delegate.encode(rawPassword);
        }

        @Override
        public boolean matches(CharSequence rawPassword, String encodedPassword) {
            matchCalls.incrementAndGet();
            VerificationGate current = gate;
            if (current != null && current.password().contentEquals(rawPassword)) {
                current.entered().countDown();
                try {
                    if (!current.resume().await(10, TimeUnit.SECONDS)) {
                        throw new IllegalStateException("Timed out waiting to verify password");
                    }
                } catch (InterruptedException ex) {
                    Thread.currentThread().interrupt();
                    throw new IllegalStateException(ex);
                }
            }
            return delegate.matches(rawPassword, encodedPassword);
        }

        void resetCount() {
            matchCalls.set(0);
        }

        int getMatchCalls() {
            return matchCalls.get();
        }
    }

    @Autowired
    private CountingPasswordEncoder countingPasswordEncoder;

    @Autowired
    private RateLimitRepository rateLimitRepository;

    @BeforeEach
    void resetEncoderCounter() {
        countingPasswordEncoder.resetCount();
    }

    @Test
    void concurrentWrongPasswordsRespectUserIpLimitBeforeBcrypt() throws Exception {
        assertThat(registerUser("ConcUser", "StrongPass123", "10.9.0.1").statusCode()).isEqualTo(201);
        countingPasswordEncoder.resetCount();

        int total = 50;
        List<Integer> codes = fireConcurrentLogins(total, i -> "ConcUser", i -> "WrongPass123", "10.9.0.1");

        long unauthorizedCount = codes.stream().filter(c -> c == 401).count();
        long tooManyCount = codes.stream().filter(c -> c == 429).count();

        System.out.println("[TEST user+ip] matchCalls=" + countingPasswordEncoder.getMatchCalls()
                + ", 401=" + unauthorizedCount + ", 429=" + tooManyCount);

        assertThat(countingPasswordEncoder.getMatchCalls()).isLessThanOrEqualTo(10);
        assertThat(unauthorizedCount).isEqualTo(10);
        assertThat(tooManyCount).isEqualTo(total - 10);
    }

    @Test
    void concurrentWrongPasswordsRespectIpLimitAcrossUsersBeforeBcrypt() throws Exception {
        int total = 70;
        countingPasswordEncoder.resetCount();

        List<Integer> codes = fireConcurrentLogins(total, i -> "NoSuchUser_" + i, i -> "WrongPass123", "10.9.0.2");

        long unauthorizedCount = codes.stream().filter(c -> c == 401).count();
        long tooManyCount = codes.stream().filter(c -> c == 429).count();

        System.out.println("[TEST ip] matchCalls=" + countingPasswordEncoder.getMatchCalls()
                + ", 401=" + unauthorizedCount + ", 429=" + tooManyCount);

        assertThat(countingPasswordEncoder.getMatchCalls()).isLessThanOrEqualTo(50);
        assertThat(unauthorizedCount).isEqualTo(50);
        assertThat(tooManyCount).isEqualTo(total - 50);

        // Verify a rejected request due to IP limit did not leak a login_ui slot for a fresh user
        String freshUserLower = "freshuser_ipfull";
        String freshUserIpKey = "login_ui:" + TokenService.sha256Hex(freshUserLower + "\010.9.0.2");
        HttpResponse<String> blockedResp = loginUser("FreshUser_IpFull", "WrongPass123", "10.9.0.2");
        assertThat(blockedResp.statusCode()).isEqualTo(429);
        Integer uiCount = jdbcTemplate.queryForObject(
                "SELECT COALESCE(MAX(hit_count), 0) FROM rate_limits WHERE bucket_key = ?",
                Integer.class,
                freshUserIpKey
        );
        assertThat(uiCount).isEqualTo(0);
    }

    @Test
    void consecutiveSuccessfulLoginsAreNotRateLimited() throws Exception {
        assertThat(registerUser("HappyUser", "StrongPass123", "10.9.0.3").statusCode()).isEqualTo(201);

        for (int i = 0; i < 60; i++) {
            HttpResponse<String> resp = loginUser("HappyUser", "StrongPass123", "10.9.0.3");
            assertThat(resp.statusCode())
                    .as("Login attempt #%d should succeed", i + 1)
                    .isEqualTo(200);
        }

        // IP failure counter should remain at 0 after successful logins
        String ipKey = "login_ip:" + TokenService.sha256Hex("10.9.0.3");
        Integer ipCount = jdbcTemplate.queryForObject(
                "SELECT COALESCE(MAX(hit_count), 0) FROM rate_limits WHERE bucket_key = ?",
                Integer.class,
                ipKey
        );
        assertThat(ipCount).isEqualTo(0);
    }

    @Test
    void successReleasesOnlyItsOwnReservationAndPreservesFailures() throws Exception {
        String username = "OverlapUser";
        String ip = "10.9.0.4";
        assertThat(registerUser(username, "StrongPass123", ip).statusCode()).isEqualTo(201);
        assertThat(loginUser(username, "WrongPass123", ip).statusCode()).isEqualTo(401);
        withPendingLogin(username, "PendingWrong123", ip, () -> {
            assertThat(loginUser(username, "StrongPass123", ip).statusCode()).isEqualTo(200);
            assertThat(queryHitCount(userIpKey(username, ip))).isEqualTo(2);
        }, 401);
        for (int i = 0; i < 8; i++) {
            assertThat(loginUser(username, "WrongPass123", ip).statusCode()).isEqualTo(401);
        }
        assertThat(loginUser(username, "StrongPass123", ip).statusCode()).isEqualTo(429);
    }

    @Test
    void lateSuccessCannotReleaseNewWindowReservation() throws Exception {
        String username = "WindowUser", ip = "10.9.0.5";
        String userIp = userIpKey(username, ip), ipKey = "login_ip:" + TokenService.sha256Hex(ip);
        assertThat(registerUser(username, "StrongPass123", ip).statusCode()).isEqualTo(201);
        withPendingLogin(username, "StrongPass123", ip, () -> {
            assertThat(jdbcTemplate.update(
                    "UPDATE rate_limits SET expires_at = '2000-01-01' WHERE bucket_key IN (?, ?)", userIp, ipKey))
                    .isEqualTo(2);
            assertThat(loginUser(username, "WrongPass123", ip).statusCode()).isEqualTo(401);
        }, 200);
        assertThat(queryHitCount(userIp)).isEqualTo(1);
        assertThat(queryHitCount(ipKey)).isEqualTo(1);
    }

    private interface WhilePending {
        void run() throws Exception;
    }

    private void withPendingLogin(String username, String password, String ip,
                                  WhilePending whilePending, int status) throws Exception {
        var gate = new CountingPasswordEncoder.VerificationGate(password);
        ExecutorService pool = Executors.newSingleThreadExecutor();
        countingPasswordEncoder.gate = gate;
        try {
            var pending = pool.submit(() -> loginUser(username, password, ip).statusCode());
            assertThat(gate.entered().await(5, TimeUnit.SECONDS)).isTrue();
            whilePending.run();
            gate.resume().countDown();
            assertThat(pending.get(10, TimeUnit.SECONDS)).isEqualTo(status);
        } finally {
            gate.resume().countDown();
            countingPasswordEncoder.gate = null;
            pool.shutdownNow();
        }
    }

    private static String userIpKey(String username, String ip) {
        return "login_ui:" + TokenService.sha256Hex(username.toLowerCase(Locale.ROOT) + "\0" + ip);
    }

    @Test
    void releaseNeverGoesNegativeOrDecrementsNewWindow() {
        String key = "login_ip:test_release_guard";
        Instant t1 = Instant.parse("2026-12-23T10:00:00Z");
        Instant exp1 = t1.plus(Duration.ofMinutes(15));

        Optional<RateLimitRepository.SlotLease> oldLeaseOpt = rateLimitRepository.tryAcquire(key, 10, t1, exp1);
        assertThat(oldLeaseOpt).isPresent();
        RateLimitRepository.SlotLease oldLease = oldLeaseOpt.get();

        // First release drops hit_count from 1 to 0
        rateLimitRepository.release(oldLease, t1.plusSeconds(1));
        assertThat(queryHitCount(key)).isEqualTo(0);

        // Second release must never drop hit_count below 0
        rateLimitRepository.release(oldLease, t1.plusSeconds(2));
        assertThat(queryHitCount(key)).isEqualTo(0);

        // Expire old window and open a brand new window at t2
        Instant t2 = t1.plus(Duration.ofMinutes(20));
        Optional<RateLimitRepository.SlotLease> newLeaseOpt =
                rateLimitRepository.tryAcquire(key, 10, t2, t2.plus(Duration.ofMinutes(15)));
        assertThat(newLeaseOpt).isPresent();
        assertThat(newLeaseOpt.get().windowStart()).isNotEqualTo(oldLease.windowStart());
        assertThat(queryHitCount(key)).isEqualTo(1);

        // Late release from the old window must NOT decrement the new window's count
        rateLimitRepository.release(oldLease, t2.plusSeconds(1));
        assertThat(queryHitCount(key)).isEqualTo(1);
    }

    private int queryHitCount(String bucketKey) {
        Integer count = jdbcTemplate.queryForObject(
                "SELECT hit_count FROM rate_limits WHERE bucket_key = ?",
                Integer.class,
                bucketKey
        );
        return count == null ? 0 : count;
    }

    private List<Integer> fireConcurrentLogins(
            int total,
            java.util.function.IntFunction<String> usernameFn,
            java.util.function.IntFunction<String> passwordFn,
            String clientIp
    ) throws Exception {
        ExecutorService pool = Executors.newFixedThreadPool(total);
        CountDownLatch ready = new CountDownLatch(total);
        CountDownLatch start = new CountDownLatch(1);
        List<Callable<Integer>> tasks = new ArrayList<>(total);
        for (int i = 0; i < total; i++) {
            String username = usernameFn.apply(i);
            String password = passwordFn.apply(i);
            tasks.add(() -> {
                ready.countDown();
                start.await();
                return loginUser(username, password, clientIp).statusCode();
            });
        }
        try {
            List<Future<Integer>> futures = new ArrayList<>(total);
            for (Callable<Integer> task : tasks) {
                futures.add(pool.submit(task));
            }
            ready.await();
            start.countDown();
            List<Integer> codes = new ArrayList<>(total);
            for (Future<Integer> future : futures) {
                codes.add(future.get());
            }
            return codes;
        } finally {
            pool.shutdownNow();
        }
    }
}
