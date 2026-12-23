package com.livedotmap.server.controller;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.livedotmap.server.security.AuthenticatedUser;
import com.livedotmap.server.service.MapService;
import com.livedotmap.server.web.ApiException;
import com.livedotmap.server.web.ValidationUtils;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping(path = "/api/maps", produces = "application/json; charset=utf-8")
public class MapController {
    private final MapService mapService;
    private final ObjectMapper objectMapper;

    public MapController(MapService mapService, ObjectMapper objectMapper) {
        this.mapService = mapService;
        this.objectMapper = objectMapper;
    }

    @GetMapping
    public ResponseEntity<Map<String, List<MapService.MapSummary>>> list(@AuthenticationPrincipal AuthenticatedUser user) {
        return ResponseEntity.ok(Map.of("maps", mapService.list(user.id())));
    }

    @PostMapping
    public ResponseEntity<MapService.CreatedMap> create(
            @AuthenticationPrincipal AuthenticatedUser user,
            @RequestBody JsonNode body
    ) {
        JsonNode expectedUserId = body.get("expectedUserId");
        if (expectedUserId != null && !user.id().equals(expectedUserId.textValue())) {
            throw new ApiException(HttpStatus.CONFLICT, "ACCOUNT_CHANGED", "账号已切换，请刷新后重试。");
        }
        String title = ValidationUtils.requireValidTitle(body);
        ValidationUtils.SerializedDocument doc = ValidationUtils.requireValidDocument(body, objectMapper);
        MapService.CreatedMap created = mapService.create(user.id(), title, doc);
        return ResponseEntity.status(HttpStatus.CREATED).body(created);
    }

    @GetMapping("/{id}")
    public ResponseEntity<MapService.MapDetail> get(
            @AuthenticationPrincipal AuthenticatedUser user,
            @PathVariable String id
    ) {
        return ResponseEntity.ok(mapService.get(user.id(), id));
    }

    @PutMapping("/{id}")
    public ResponseEntity<MapService.SaveResult> save(
            @AuthenticationPrincipal AuthenticatedUser user,
            @PathVariable String id,
            @RequestBody JsonNode body
    ) {
        int baseVersion = ValidationUtils.requireValidBaseVersion(body);
        ValidationUtils.SerializedDocument doc = ValidationUtils.requireValidDocument(body, objectMapper);
        return ResponseEntity.ok(mapService.save(user.id(), id, baseVersion, doc));
    }

    @PatchMapping("/{id}")
    public ResponseEntity<MapService.RenameResult> rename(
            @AuthenticationPrincipal AuthenticatedUser user,
            @PathVariable String id,
            @RequestBody JsonNode body
    ) {
        String title = ValidationUtils.requireValidTitle(body);
        return ResponseEntity.ok(mapService.rename(user.id(), id, title));
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<Void> delete(
            @AuthenticationPrincipal AuthenticatedUser user,
            @PathVariable String id
    ) {
        mapService.delete(user.id(), id);
        return ResponseEntity.noContent().build();
    }
}
