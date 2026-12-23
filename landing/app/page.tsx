import LandingAccount from "./landing-account";

export default function Home() {
  return (
    <>
      <main>
        {/* Hero #top */}
        <section id="top" className="hero">
          <div data-hero-arc aria-hidden="true">
            <span className="arc-sky"></span>
            <div className="arc-lens"><i className="arc-face"></i><i className="arc-band"></i><i className="arc-inner"></i><i className="arc-rim"></i><i className="arc-glint"></i></div>
            <div className="arc-lens"><i className="arc-face"></i><i className="arc-band"></i><i className="arc-inner"></i><i className="arc-rim"></i></div>
            <div className="arc-lens"><i className="arc-face"></i><i className="arc-band"></i><i className="arc-inner"></i><i className="arc-rim"></i></div>
          </div>

          <div className="hero-stage">
            <div className="hero-center">
              <div className="hero-lockup">
                <h1 className="hero-title">
                  <a
                    id="hero-entry"
                    className="hero-entry"
                    href="/app.html"
                    aria-describedby="hero-entry-desc"
                  >
                    <span className="hero-title-text">你的项目<br className="m-br" />记忆空间</span>
                    <svg className="hero-mobile-arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <line x1="4" y1="12" x2="19" y2="12"/>
                      <polyline points="13 6 19 12 13 18"/>
                    </svg>
                    <span className="hero-hint" aria-hidden="true">
                      <span>进入项目空间</span>
                      <svg className="hero-hint-arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                        <line x1="5" y1="12" x2="19" y2="12"/>
                        <polyline points="13 6 19 12 13 18"/>
                      </svg>
                    </span>
                  </a>
                </h1>
                <span className="hero-brand">活点地图</span>
              </div>
              <span id="hero-entry-desc" className="sr-only">打开线上版项目空间（/app.html）</span>
            </div>
          </div>

          <a className="hero-down" href="#intro" aria-label="向下看介绍">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <line x1="12" y1="3" x2="12" y2="21"/>
              <polyline points="5 14 12 21 19 14"/>
            </svg>
          </a>
        </section>

        <LandingAccount />

        <section id="intro" className="band band-intro">
          <div className="container">
            <h2 className="sec-title sec-title-intro">
              <span>人与 AI，<br className="m-br" />一份记忆。</span>
              <svg className="ph-icon" viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="16" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="56" cy="64" r="24"/><circle cx="56" cy="192" r="24"/><circle cx="192" cy="128" r="32"/>
                <path d="m78 74 85 40m-85 68 85-40"/>
              </svg>
            </h2>
            <figure className="frame">
              <figcaption className="frame-bar">
                <span className="frame-dots" aria-hidden="true"><i></i><i></i><i></i></span>
                <span className="frame-label"><svg className="frame-icon" viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="18" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="32" y="48" width="192" height="128" rx="16"/><path d="M96 224h64"/><path d="M128 176v48"/></svg>Windows 版 · 实际操作</span>
              </figcaption>
              <div
                className="evidence-slot"
                data-evidence="S0"
                data-src-d="/media/s0-d.mp4"
                data-src-m="/media/s0-m.mp4"
                data-poster-d="/media/s0-d.jpg"
                data-poster-m="/media/s0-m.jpg"
              >
                <img className="clip-poster" alt="" aria-hidden="true" decoding="async" />
                <video className="clip-video" muted loop playsInline webkit-playsinline="" preload="none" disablePictureInPicture disableRemotePlayback aria-label="录屏：人在地图上写下标注，GPT-6.2 Sol 读到标注，并把结论记进节点正文。"></video>
              </div>
            </figure>
          </div>
        </section>

        <section id="demo" className="band band-media">
          <div className="container">
            <div className="sec-head">
              <h2 className="sec-title sec-title-inline">
                <span className="sec-title-text">先把想法画下来</span>
                <span className="sec-icons" aria-hidden="true">
                  <svg className="ph-icon" viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="16" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M40 216l14-54L170 46a16 16 0 0 1 23 0l17 17a16 16 0 0 1 0 23L94 202l-54 14Z"/>
                    <path d="m150 66 40 40M54 162l40 40M130 216h86"/>
                  </svg>
                </span>
              </h2>
            </div>
            <figure className="frame">
              <figcaption className="frame-bar">
                <span className="frame-dots" aria-hidden="true"><i></i><i></i><i></i></span>
                <span className="frame-label"><svg className="frame-icon" viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="18" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="128" cy="128" r="96"/><path d="M32 128h192"/><path d="M128 32c-56 56-56 136 0 192 56-56 56-136 0-192Z"/></svg>线上版 · livedotmap.top</span>
              </figcaption>
              <div
                className="evidence-slot"
                data-evidence="S1"
                data-src-d="/media/s1-d.mp4"
                data-src-m="/media/s1-m.mp4"
                data-poster-d="/media/s1-d.jpg"
                data-poster-m="/media/s1-m.jpg"
              >
                <img className="clip-poster" alt="" aria-hidden="true" decoding="async" />
                <video className="clip-video" muted loop playsInline webkit-playsinline="" preload="none" disablePictureInPicture disableRemotePlayback aria-label="录屏：在线上版里写下目标、画出两个方案，再导出地图。"></video>
              </div>
            </figure>
          </div>
        </section>

        <section id="ai-memory" className="band band-media">
          <div className="container">
            <div className="sec-head">
              <h2 className="sec-title sec-title-inline">
                <span className="sec-title-text">AI 记进同一张图</span>
                <span className="sec-icons" aria-hidden="true">
                  <svg className="ph-icon" viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="16" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M64 192l34-34"/>
                    <path d="M158 98l34-34"/>
                    <path d="M126 170l-40-40 24-24a28.3 28.3 0 0 1 40 40Z"/>
                    <path d="M130 86l40 40-24 24a28.3 28.3 0 0 1-40-40Z"/>
                    <path d="M64 80h16"/>
                    <path d="M176 176h16"/>
                    <path d="M80 64v16"/>
                    <path d="M176 160v16"/>
                  </svg>
                </span>
              </h2>
              <p className="sec-sub">
                <a className="sec-link" href="/agent-kit/index.html">在 Windows 版里接入 AI →</a>
              </p>
            </div>
            <figure className="frame">
              <figcaption className="frame-bar">
                <span className="frame-dots" aria-hidden="true"><i></i><i></i><i></i></span>
                <span className="frame-label"><svg className="frame-icon" viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="18" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="32" y="48" width="192" height="128" rx="16"/><path d="M96 224h64"/><path d="M128 176v48"/></svg>Windows 版 · GPT-6.2 Sol</span>
              </figcaption>
              <div
                className="evidence-slot"
                data-evidence="S2"
                data-src-d="/media/s2-d.mp4"
                data-src-m="/media/s2-m.mp4"
                data-poster-d="/media/s2-d.jpg"
                data-poster-m="/media/s2-m.jpg"
              >
                <img className="clip-poster" alt="" aria-hidden="true" decoding="async" />
                <video className="clip-video" muted loop playsInline webkit-playsinline="" preload="none" disablePictureInPicture disableRemotePlayback aria-label="录屏：在 Windows 版里让 GPT-6.2 Sol 记下云端版后端用 Spring Boot 3 和 JDK 17，地图上多出一个节点。"></video>
              </div>
            </figure>
          </div>
        </section>

        <section id="switch-ai" className="band band-media">
          <div className="container">
            <div className="sec-head">
              <h2 className="sec-title sec-title-inline">
                <span className="sec-title-text">换个 AI，接着聊</span>
                <span className="sec-icons" aria-hidden="true">
                  <svg className="ph-icon" viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="16" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M45.4 177a68 68 0 1 1 25.6 25.6L40 212Z"/>
                    <path d="M96 154a68 68 0 0 0 114.6 31L224 204l-13.2-29.8A68 68 0 0 0 112 96"/>
                  </svg>
                </span>
              </h2>
            </div>
            <figure className="frame">
              <figcaption className="frame-bar">
                <span className="frame-dots" aria-hidden="true"><i></i><i></i><i></i></span>
                <span className="frame-label"><svg className="frame-icon" viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="18" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="32" y="48" width="192" height="128" rx="16"/><path d="M96 224h64"/><path d="M128 176v48"/></svg>Windows 版 · Claude Sonnet 5.6</span>
              </figcaption>
              <div
                className="evidence-slot"
                data-evidence="S3"
                data-src-d="/media/s3-d.mp4"
                data-src-m="/media/s3-m.mp4"
                data-poster-d="/media/s3-d.jpg"
                data-poster-m="/media/s3-m.jpg"
              >
                <img className="clip-poster" alt="" aria-hidden="true" decoding="async" />
                <video className="clip-video" muted loop playsInline webkit-playsinline="" preload="none" disablePictureInPicture disableRemotePlayback aria-label="录屏：人在节点上贴标注“手机端也要能用”，Claude Sonnet 5.6 读地图后把回应写回同一个节点。"></video>
              </div>
            </figure>
          </div>
        </section>

        {/* 4. 保存 #save */}
        <section id="save" className="band band-media">
          <div className="container">
            <div className="sec-head">
              <h2 className="sec-title sec-title-inline">
                <span className="sec-title-text">换个对话，接着做</span>
                <span className="sec-icons" aria-hidden="true">
                  {/* Phosphor-style BookmarkSimple */}
                  <svg className="ph-icon" viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="16" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M192 224l-64-40-64 40V48a8 8 0 0 1 8-8h112a8 8 0 0 1 8 8Z"/>
                  </svg>
                </span>
              </h2>
            </div>

            <figure className="frame">
              <figcaption className="frame-bar">
                <span className="frame-dots" aria-hidden="true"><i></i><i></i><i></i></span>
                <span className="frame-label"><svg className="frame-icon" viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="18" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="32" y="48" width="192" height="128" rx="16"/><path d="M96 224h64"/><path d="M128 176v48"/></svg>Windows 版 · GPT-6.2 Sol 新对话</span>
              </figcaption>
              <div
                className="evidence-slot"
                data-evidence="S4"
                data-src-d="/media/s4-d.mp4"
                data-src-m="/media/s4-m.mp4"
                data-poster-d="/media/s4-d.jpg"
                data-poster-m="/media/s4-m.jpg"
              >
                <img className="clip-poster" alt="" aria-hidden="true" decoding="async" />
                <video className="clip-video" muted loop playsInline webkit-playsinline="" preload="none" disablePictureInPicture disableRemotePlayback aria-label="录屏：在全新的 GPT-6.2 Sol 对话里问之前的决定，它读地图后答出后端选型和手机端要求。"></video>
              </div>
            </figure>
          </div>
        </section>

        {/* 5. 收尾 #share */}
        <section id="share" className="band band-media">
          <div className="container">
            <div className="sec-head">
              <h2 className="sec-title sec-title-inline">
                <span className="sec-title-text">项目到哪了，<br className="m-br" />打开就知道</span>
                <span className="sec-icons" aria-hidden="true">
                  {/* Phosphor-style FlagCheckered */}
                  <svg className="ph-icon" viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="16" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M40 216V56"/>
                    <path d="M40 56c48-28 120 28 176 0v112c-56 28-128-28-176 0"/>
                    <path d="M40 112c48-28 120 28 176 0"/>
                    <path d="M98 49v112"/>
                    <path d="M158 63v112"/>
                  </svg>
                </span>
              </h2>
            </div>

            <figure className="frame">
              <figcaption className="frame-bar">
                <span className="frame-dots" aria-hidden="true"><i></i><i></i><i></i></span>
                <span className="frame-label"><svg className="frame-icon" viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="18" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="32" y="48" width="192" height="128" rx="16"/><path d="M96 224h64"/><path d="M128 176v48"/></svg>Windows 版 · 一个真实项目</span>
              </figcaption>
              <div
                className="evidence-slot"
                data-evidence="S5"
                data-src-d="/media/s5-d.mp4"
                data-src-m="/media/s5-m.mp4"
                data-poster-d="/media/s5-d.jpg"
                data-poster-m="/media/s5-m.jpg"
              >
                <img className="clip-poster" alt="" aria-hidden="true" decoding="async" />
                <video className="clip-video" muted loop playsInline webkit-playsinline="" preload="none" disablePictureInPicture disableRemotePlayback aria-label="录屏：查看一个真实项目的进度图，放大后点开节点，读到当时的记录。"></video>
              </div>
            </figure>
          </div>
        </section>

        {/* Secondary strip (no heading, icon + label only) */}
        <section id="more" className="band band-secondary" aria-label="其他特性">
          <div className="container">
            <ul className="secondary-row">
              <li className="secondary-item">
                {/* Phosphor-style TreeStructure */}
                <svg className="secondary-icon" viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="16" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="24" y="100" width="56" height="56" rx="8"/>
                  <rect x="168" y="40" width="64" height="64" rx="8"/>
                  <rect x="168" y="152" width="64" height="64" rx="8"/>
                  <path d="M80 128h40"/>
                  <path d="M168 72h-24a24 24 0 0 0-24 24v64a24 24 0 0 0 24 24h24"/>
                </svg>
                <span>思路看得清</span>
              </li>
              <li className="secondary-item">
                {/* Phosphor-style ClockCounterClockwise */}
                <svg className="secondary-icon" viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="16" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M71.6 184A88 88 0 1 0 65.8 65.8L32 100"/>
                  <path d="M32 60v40h40"/>
                  <path d="M128 80v48l40 24"/>
                </svg>
                <span>改动可回溯</span>
              </li>
              <li className="secondary-item">
                {/* Phosphor-style Lightning */}
                <svg className="secondary-icon" viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="16" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <polygon points="160 16 144 96 208 120 96 240 112 160 48 136 160 16"/>
                </svg>
                <span>更省 token</span>
              </li>
            </ul>
          </div>
        </section>
      </main>

      <footer className="site-footer">
        <div className="container footer-inner">
          <a href="https://github.com/hhh-dahah/live-dot-map/releases/latest/download/LiveDotMapSetup.exe">下载 Windows 版</a>
          <a href="/agent-kit/index.html">接入说明</a>
          <a href="https://github.com/hhh-dahah/live-dot-map" target="_blank" rel="noreferrer">GitHub</a>
          <a href="https://github.com/hhh-dahah/live-dot-map/issues" target="_blank" rel="noreferrer">反馈问题</a>
          <a href="https://www.apache.org/licenses/LICENSE-2.0" target="_blank" rel="noreferrer">Apache-2.0</a>
        </div>
      </footer>
      <script defer src="/assets/hero-glass/hero-arc.js" />
      <script defer src="/landing-runtime.js" />
    </>
  );
}
