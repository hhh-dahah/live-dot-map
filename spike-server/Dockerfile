# Stage 1: build fat jar with Maven + JDK 17
FROM maven:3.9.9-eclipse-temurin-17-alpine AS build
WORKDIR /src
COPY pom.xml .
RUN mvn -B -q dependency:go-offline
COPY src ./src
RUN mvn -B -q package -DskipTests

# Stage 2: minimal JRE 17 runtime listening on $PORT
FROM eclipse-temurin:17-jre-alpine
WORKDIR /app
COPY --from=build /src/target/ldm-api-spike-0.1.0.jar /app/app.jar
ENV PORT=8080
EXPOSE 8080
ENTRYPOINT ["java", "-XX:+UseSerialGC", "-XX:MaxRAMPercentage=70.0", "-Djava.security.egd=file:/dev/./urandom", "-jar", "/app/app.jar"]
