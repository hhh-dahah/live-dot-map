FROM maven:3.9.9-eclipse-temurin-17 AS build
WORKDIR /build

# Cache dependencies separately from source code
COPY pom.xml ./
RUN mvn -B -q dependency:go-offline

COPY src ./src
RUN mvn -B -q package -DskipTests

FROM eclipse-temurin:17-jre-jammy AS runtime
WORKDIR /app

# Create unprivileged user
RUN groupadd -r app && useradd -r -g app -s /usr/sbin/nologin app

# Matches <finalName>livedotmap-server</finalName> in pom.xml
COPY --from=build --chown=app:app /build/target/livedotmap-server.jar /app/app.jar

USER app

ENV PORT=8080
EXPOSE 8080

ENTRYPOINT ["sh", "-c", "exec java -Xms128m -Xmx1024m -XX:MaxMetaspaceSize=256m -XX:TieredStopAtLevel=1 -Djava.security.egd=file:/dev/./urandom -Dserver.port=${PORT:-8080} -jar /app/app.jar"]
