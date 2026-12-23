package com.livedotmap.server.service;

import com.livedotmap.server.repository.RateLimitRepository;
import com.livedotmap.server.repository.SessionRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.time.Clock;
import java.time.Instant;

@Service
public class MaintenanceService {
    private static final Logger log = LoggerFactory.getLogger(MaintenanceService.class);

    private final SessionRepository sessionRepository;
    private final RateLimitRepository rateLimitRepository;
    private final Clock clock;

    public MaintenanceService(SessionRepository sessionRepository,
                              RateLimitRepository rateLimitRepository,
                              Clock clock) {
        this.sessionRepository = sessionRepository;
        this.rateLimitRepository = rateLimitRepository;
        this.clock = clock;
    }

    @Scheduled(fixedDelayString = "PT10M", initialDelayString = "PT1M")
    public void purgeExpiredRows() {
        Instant now = clock.instant();
        int sessions = sessionRepository.deleteExpired(now);
        int limits = rateLimitRepository.deleteExpired(now);
        if (sessions > 0 || limits > 0) {
            log.info("Purged {} expired sessions and {} expired rate-limit entries", sessions, limits);
        }
    }
}
