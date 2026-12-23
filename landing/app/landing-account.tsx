"use client";

import { useEffect, useState } from "react";

export default function LandingAccount() {
  const [signedIn, setSignedIn] = useState(false);

  useEffect(() => {
    const request = new AbortController();
    const timer = window.setTimeout(() => request.abort(), 1800);
    fetch("/api/auth/me", {
      credentials: "same-origin",
      cache: "no-store",
      signal: request.signal,
    }).then(response => response.ok ? response.json() : null)
      .then(user => {
        if (!user?.id || request.signal.aborted) return;
        document.getElementById("hero-entry")?.setAttribute("href", "/cloud/#/maps");
        const description = document.getElementById("hero-entry-desc");
        if (description) description.textContent = "我的地图";
        setSignedIn(true);
      })
      .catch(() => {})
      .finally(() => window.clearTimeout(timer));
    return () => {
      request.abort();
      window.clearTimeout(timer);
    };
  }, []);

  return (
    <nav className="landing-account" aria-label="账号">
      {signedIn ? (
        <a id="landing-maps" className="landing-account-primary" href="/cloud/#/maps">我的地图</a>
      ) : (
        <>
          <a id="landing-login" href="/cloud/#/login">登录</a>
          <a id="landing-register" className="landing-account-primary" href="/cloud/#/register">注册</a>
        </>
      )}
    </nav>
  );
}
