package com.livedotmap.server.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.livedotmap.server.repository.MapRepository;
import com.livedotmap.server.repository.UserRepository;
import com.livedotmap.server.web.ApiException;
import com.livedotmap.server.web.ValidationUtils;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

@Service
public class MapService {
    private final UserRepository userRepository;
    private final MapRepository mapRepository;
    private final ObjectMapper objectMapper;
    private final Clock clock;

    public MapService(UserRepository userRepository,
                      MapRepository mapRepository,
                      ObjectMapper objectMapper,
                      Clock clock) {
        this.userRepository = userRepository;
        this.mapRepository = mapRepository;
        this.objectMapper = objectMapper;
        this.clock = clock;
    }

    public List<MapSummary> list(String userId) {
        return mapRepository.listByUserId(userId).stream()
                .map(row -> new MapSummary(
                        row.id(),
                        row.title(),
                        row.version(),
                        row.sizeBytes(),
                        formatUtc(row.createdAt()),
                        formatUtc(row.updatedAt())
                ))
                .toList();
    }

    // On TiDB the count must see commits made while waiting for the user lock.
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public CreatedMap create(String userId, String title, ValidationUtils.SerializedDocument doc) {
        if (!userRepository.lockById(userId)) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "UNAUTHENTICATED", "请先登录");
        }
        int existingCount = mapRepository.countByUserId(userId);
        if (existingCount >= ValidationUtils.MAX_MAPS_PER_USER) {
            throw new ApiException(HttpStatus.CONFLICT, "MAP_LIMIT_REACHED", "每个账号最多保存 50 张地图");
        }

        String mapId = UUID.randomUUID().toString();
        Instant now = nowMillis();
        mapRepository.insert(mapId, userId, title, doc.json(), doc.sizeBytes(), now);
        String ts = formatUtc(now);
        return new CreatedMap(mapId, title, 1, ts, ts);
    }

    public MapDetail get(String userId, String mapId) {
        MapRepository.MapDetailRow row = mapRepository.findByIdAndUserId(mapId, userId)
                .orElseThrow(MapService::notFound);
        JsonNode document;
        try {
            document = objectMapper.readTree(row.documentJson());
        } catch (JsonProcessingException ex) {
            throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "INTERNAL_ERROR", "地图数据读取失败");
        }
        return new MapDetail(
                row.id(),
                row.title(),
                row.version(),
                document,
                formatUtc(row.createdAt()),
                formatUtc(row.updatedAt())
        );
    }

    public SaveResult save(String userId, String mapId, int baseVersion, ValidationUtils.SerializedDocument doc) {
        Instant now = nowMillis();
        int updated = mapRepository.updateDocumentIfVersionMatches(
                mapId, userId, baseVersion, doc.json(), doc.sizeBytes(), now
        );
        if (updated == 1) {
            return new SaveResult(baseVersion + 1, formatUtc(now));
        }

        Optional<Integer> currentVersion = mapRepository.findVersionByIdAndUserId(mapId, userId);
        if (currentVersion.isEmpty()) {
            throw notFound();
        }
        throw new ApiException(
                HttpStatus.CONFLICT,
                "VERSION_CONFLICT",
                "地图已被其他操作更新，请先处理冲突",
                currentVersion.get()
        );
    }

    @Transactional
    public RenameResult rename(String userId, String mapId, String title) {
        Instant now = nowMillis();
        int updated = mapRepository.updateTitle(mapId, userId, title, now);
        if (updated == 0) {
            throw notFound();
        }
        MapRepository.MapMetaRow meta = mapRepository.findMetaByIdAndUserId(mapId, userId)
                .orElseThrow(MapService::notFound);
        return new RenameResult(meta.id(), meta.title(), meta.version(), formatUtc(meta.updatedAt()));
    }

    public void delete(String userId, String mapId) {
        int deleted = mapRepository.deleteByIdAndUserId(mapId, userId);
        if (deleted == 0) {
            throw notFound();
        }
    }

    private Instant nowMillis() {
        return clock.instant().truncatedTo(ChronoUnit.MILLIS);
    }

    private static String formatUtc(Instant instant) {
        return instant.toString();
    }

    private static ApiException notFound() {
        return new ApiException(HttpStatus.NOT_FOUND, "NOT_FOUND", "地图不存在");
    }

    public record MapSummary(String id, String title, int version, int sizeBytes,
                             String createdAt, String updatedAt) {
    }

    public record CreatedMap(String id, String title, int version,
                             String createdAt, String updatedAt) {
    }

    public record MapDetail(String id, String title, int version, JsonNode document,
                            String createdAt, String updatedAt) {
    }

    public record SaveResult(int version, String updatedAt) {
    }

    public record RenameResult(String id, String title, int version, String updatedAt) {
    }
}
