param(
    [string]$EnvFile = (Join-Path $PSScriptRoot ".env.local")
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path $EnvFile)) {
    throw "Env file not found: $EnvFile (copy .env.example to .env.local and fill values)"
}

# Load key=value pairs without printing secret values
Get-Content -Path $EnvFile -Encoding UTF8 | ForEach-Object {
    $line = $_.Trim()
    if ([string]::IsNullOrWhiteSpace($line) -or $line.StartsWith("#")) {
        return
    }
    $eqIndex = $line.IndexOf("=")
    if ($eqIndex -lt 1) {
        return
    }
    $key = $line.Substring(0, $eqIndex).Trim()
    $val = $line.Substring($eqIndex + 1).Trim()
    [System.Environment]::SetEnvironmentVariable($key, $val, "Process")
}

$env:JAVA_HOME = "C:\Users\Thomas\.jdks\jdk-17.0.21+9"
$env:PATH = "$env:JAVA_HOME\bin;$env:PATH"
$mvn = "D:\apache-maven\apache-maven-3.9.9\bin\mvn.cmd"
$jarPath = Join-Path $PSScriptRoot "target\livedotmap-server.jar"

if (-not $env:PORT) {
    $env:PORT = "8080"
}

if (-not (Test-Path $jarPath)) {
    Write-Host "Jar not found, building with Maven..."
    & $mvn -f (Join-Path $PSScriptRoot "pom.xml") package -DskipTests
    if ($LASTEXITCODE -ne 0) {
        throw "Maven package failed with exit code $LASTEXITCODE"
    }
}

Write-Host "Starting LiveDotMap server on port $($env:PORT)..."
& "$env:JAVA_HOME\bin\java.exe" -Xms128m -Xmx512m -XX:TieredStopAtLevel=1 -jar $jarPath
