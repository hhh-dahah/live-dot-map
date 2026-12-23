# 活点地图云端后端（Spring Boot 3 + JDK 17 + MySQL/TiDB）

负责账号注册/登录/会话管理与云端地图的增删改查。所有接口、错误码、限制和安全约束以 `接口约定.md` 为准。

## 本地环境准备

- JDK 17：`C:\Users\Thomas\.jdks\jdk-17.0.21+9`
- Maven：`D:\apache-maven\apache-maven-3.9.9\bin\mvn.cmd`
- 本地独立 MySQL 8.0 实例（端口 `3307`，数据目录 `D:\ldm-local\mysql`，不碰系统服务 `MySQL80`）

启停本地数据库：

```powershell
powershell -ExecutionPolicy Bypass -File D:\ldm-local\start-mysql.ps1
powershell -ExecutionPolicy Bypass -File D:\ldm-local\stop-mysql.ps1
```

## 环境变量

复制 `.env.example` 为 `.env.local` 并填入真实值（`.env.local` 已被 `.gitignore` 忽略，切勿提交）。

核心变量：`SPRING_DATASOURCE_URL`、`SPRING_DATASOURCE_USERNAME`、`SPRING_DATASOURCE_PASSWORD`、`LDM_PROXY_SECRET`、`LDM_COOKIE_SECURE`（本地 http 设为 `false`）、`PORT`（默认 `8080`）。

## 本地启动

```powershell
powershell -ExecutionPolicy Bypass -File server\run-local.ps1
```

启动时会自动执行 `schema.sql`（所有建表语句均可重复执行，兼容 MySQL 8 与 TiDB Cloud Starter）。

## 运行测试

集成测试会连接真实 MySQL（`3307` 的 `livedotmap_test`），并从 `server/.env.local`（或进程环境变量）读取数据库地址与凭证：

```powershell
$env:JAVA_HOME = "C:\Users\Thomas\.jdks\jdk-17.0.21+9"
# 如未在环境变量中设置，先按 .env.local 加载
D:\apache-maven\apache-maven-3.9.9\bin\mvn.cmd -f server\pom.xml clean verify
```

## 目录结构

```text
server/
  src/main/java/com/livedotmap/server/
    config/      应用配置、Spring Security 链、时钟与定时清理
    security/    代理密钥校验、CSRF 头校验、请求体限制、Cookie 会话认证
    controller/  HTTP 接口层（auth / maps / health）
    service/     业务逻辑（校验、BCrypt、并发上限、原子保存、限流）
    repository/  JdbcTemplate 参数化 SQL 访问层
    web/         统一错误格式、异常映射、输入校验、请求体包装
  src/main/resources/
    application.yml
    schema.sql
  src/test/java/com/livedotmap/server/
    IntegrationTestBase.java
    AuthIntegrationTest.java
    MapIntegrationTest.java
    SecurityAndLimitsIntegrationTest.java
    MissingProxySecretStartupTest.java
```

## 数据库表结构

- `users`：账号信息，`username_lower` 建唯一索引实现英文不区分大小写判重。
- `sessions`：只保存会话令牌的 SHA-256 哈希（`token_hash`），不保存原文；定时清理过期行。
- `maps`：云端地图，正文用 `MEDIUMTEXT`（`utf8mb4`），通过 `version` 实现原子乐观锁更新。
- `rate_limits`：数据库持久化的限流计数表（用户名+IP 失败、IP 失败、IP 注册）。

## 部署（Dockerfile）

`Dockerfile` 为多阶段构建，产出镜像基于 `eclipse-temurin:17-jre-jammy`，以非 root 用户运行，监听 `$PORT`，限制 JVM 堆内存并启用 `-XX:TieredStopAtLevel=1` 缩短冷启动。
