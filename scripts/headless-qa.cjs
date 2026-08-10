#!/usr/bin/env node
"use strict";
/* eslint-disable @typescript-eslint/no-require-imports */

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");

const projectRoot = path.resolve(__dirname, "..");
const outputDir = path.resolve(
  process.env.QA_OUTPUT_DIR || path.join(os.tmpdir(), "qualyds-qa"),
);
const reportPath = path.join(outputDir, "report.json");
const baseUrl = process.env.BASE_URL || "http://127.0.0.1:3000";
const appBasePath = new URL(baseUrl).pathname.replace(/\/+$/, "");
const timeoutMs = positiveInteger(process.env.QA_TIMEOUT_MS, 45_000);
const settleMs = positiveInteger(process.env.QA_SETTLE_MS, 900);
const expectedProjectCount = 10;

const viewportProfiles = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "mobile", width: 390, height: 844 },
];

function positiveInteger(rawValue, fallback) {
  const parsed = Number.parseInt(rawValue || "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function truncate(value, maxLength = 1_500) {
  const stringValue = String(value ?? "");
  return stringValue.length > maxLength
    ? `${stringValue.slice(0, maxLength)}…`
    : stringValue;
}

function safeUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (["http:", "https:", "ws:", "wss:"].includes(parsed.protocol)) {
      return `${parsed.protocol}//${parsed.host}${parsed.pathname}`;
    }
    return `${parsed.protocol}${parsed.pathname || ""}`;
  } catch {
    return truncate(rawUrl, 300);
  }
}

function isLoopbackHostname(hostname) {
  const normalized = String(hostname || "")
    .replace(/^\[/, "")
    .replace(/\]$/, "")
    .toLowerCase();
  return (
    normalized === "localhost" ||
    normalized === "127.0.0.1" ||
    normalized === "::1"
  );
}

function normalizeText(value) {
  return String(value ?? "")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function routeUrl(routePath) {
  const target = new URL(baseUrl);
  const normalizedRoute = routePath === "/" ? "/" : `/${routePath.replace(/^\/+/, "")}`;
  target.pathname = `${appBasePath}${normalizedRoute}` || "/";
  target.search = "";
  target.hash = "";
  return target.href;
}

function expectedRouteSelector(routePath) {
  const normalized = routePath.replace(/\/+$/, "") || "/";
  if (normalized === "/") return ".homePage";
  if (normalized === "/projects") return ".projectsPage";
  if (normalized.startsWith("/projects/")) return ".projectPage";
  if (normalized === "/the-studio") return ".aboutPage";
  if (normalized.startsWith("/the-studio/")) return ".aboutDetailPage";
  return ".page";
}

function loadAgencyContent() {
  const manifestPath = path.join(projectRoot, "content", "agency.fr.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  if (
    !Array.isArray(manifest.projects) ||
    manifest.projects.length !== expectedProjectCount
  ) {
    throw new Error(
      `Expected exactly ${expectedProjectCount} projects in ${manifestPath}; found ${
        manifest.projects?.length ?? "none"
      }.`,
    );
  }
  if (!Array.isArray(manifest.studio) || manifest.studio.length !== 6) {
    throw new Error(
      `Expected exactly 6 studio scenes in ${manifestPath}; found ${
        manifest.studio?.length ?? "none"
      }.`,
    );
  }
  return manifest;
}

function tryRequire(candidate) {
  try {
    const loaded = require(candidate);
    return loaded?.chromium ? loaded : null;
  } catch {
    return null;
  }
}

function loadPlaywright() {
  const candidates = [];
  const addCandidate = (candidate) => {
    if (candidate && !candidates.includes(candidate)) {
      candidates.push(candidate);
    }
  };

  const configuredDirs = [
    process.env.PLAYWRIGHT_MODULE_DIR,
    ...(process.env.NODE_PATH || "").split(path.delimiter),
  ].filter(Boolean);
  const userProfile =
    process.env.USERPROFILE || process.env.HOME || process.env.HOMEDRIVE;
  if (userProfile) {
    configuredDirs.push(
      path.join(
        userProfile,
        ".cache",
        "codex-runtimes",
        "codex-primary-runtime",
        "dependencies",
        "node",
        "node_modules",
      ),
    );
  }

  for (const configuredDir of configuredDirs) {
    const absoluteDir = path.resolve(configuredDir);
    addCandidate(absoluteDir);
    addCandidate(path.join(absoluteDir, "playwright"));
    addCandidate(path.join(absoluteDir, "playwright-core"));
  }

  addCandidate("playwright");
  addCandidate("playwright-core");

  for (const candidate of candidates) {
    const loaded = tryRequire(candidate);
    if (loaded) {
      return { playwright: loaded, moduleSource: candidate };
    }
  }

  // NODE_PATH may have been supplied after Node initialized its lookup paths.
  if (process.env.NODE_PATH) {
    Module._initPaths();
    for (const packageName of ["playwright", "playwright-core"]) {
      const loaded = tryRequire(packageName);
      if (loaded) {
        return { playwright: loaded, moduleSource: packageName };
      }
    }
  }

  throw new Error(
    "Playwright is unavailable. Install/provide playwright or playwright-core, " +
      "or set PLAYWRIGHT_MODULE_DIR/NODE_PATH to a directory that contains it.",
  );
}

function findChromiumExecutable(chromium) {
  const explicitCandidates = [
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
    process.env.CHROME_PATH,
  ].filter(Boolean);

  try {
    explicitCandidates.push(chromium.executablePath());
  } catch {
    // The installed Playwright package can exist without its matching browser.
  }

  const browserRoot =
    process.env.PLAYWRIGHT_BROWSERS_PATH ||
    (process.env.LOCALAPPDATA
      ? path.join(process.env.LOCALAPPDATA, "ms-playwright")
      : null);

  if (browserRoot && fs.existsSync(browserRoot)) {
    const browserDirs = fs
      .readdirSync(browserRoot, { withFileTypes: true })
      .filter(
        (entry) =>
          entry.isDirectory() &&
          /^(chromium|chromium_headless_shell)-\d+$/.test(entry.name),
      )
      .sort((left, right) => {
        const leftRevision = Number.parseInt(left.name.match(/\d+$/)?.[0] || "0", 10);
        const rightRevision = Number.parseInt(
          right.name.match(/\d+$/)?.[0] || "0",
          10,
        );
        return rightRevision - leftRevision;
      });

    for (const entry of browserDirs) {
      const directory = path.join(browserRoot, entry.name);
      explicitCandidates.push(
        path.join(directory, "chrome-win64", "chrome.exe"),
        path.join(directory, "chrome-win", "chrome.exe"),
        path.join(
          directory,
          "chrome-headless-shell-win64",
          "chrome-headless-shell.exe",
        ),
      );
    }
  }

  return explicitCandidates.find(
    (candidate) => candidate && fs.existsSync(path.resolve(candidate)),
  );
}

async function launchBrowser(chromium) {
  const options = {
    headless: true,
    args: [
      "--disable-background-networking",
      "--disable-component-update",
      "--disable-default-apps",
      "--disable-domain-reliability",
      "--disable-features=MediaRouter,OptimizationHints,Translate",
      "--disable-sync",
      "--enable-unsafe-swiftshader",
      "--ignore-gpu-blocklist",
      "--metrics-recording-only",
      "--no-first-run",
      "--no-default-browser-check",
    ],
  };

  try {
    return {
      browser: await chromium.launch(options),
      executable: chromium.executablePath?.() || "Playwright managed Chromium",
      usedExecutableFallback: false,
    };
  } catch (initialError) {
    const executablePath = findChromiumExecutable(chromium);
    if (!executablePath) {
      throw new Error(
        `Chromium launch failed and no installed ms-playwright Chromium was found: ${truncate(
          initialError.message,
        )}`,
      );
    }
    return {
      browser: await chromium.launch({ ...options, executablePath }),
      executable: executablePath,
      usedExecutableFallback: true,
      initialLaunchError: truncate(initialError.message),
    };
  }
}

function createReport(moduleSource) {
  return {
    startedAt: new Date().toISOString(),
    baseUrl,
    browserPlugin: "not available; terminal Playwright requested",
    playwrightModule: moduleSource,
    browserExecutable: null,
    usedExecutableFallback: false,
    viewports: viewportProfiles,
    checks: [],
    interactions: [],
    screenshots: [],
    diagnostics: {
      consoleErrors: [],
      consoleWarnings: [],
      pageErrors: [],
      failedRequests: [],
      blockedExternalRequests: [],
    },
    summary: {
      passed: 0,
      failed: 0,
      warnings: 0,
    },
  };
}

function addCheck(report, name, passed, details = "", severity = "failure") {
  let status = "passed";
  if (!passed) {
    status = severity === "warning" ? "warning" : "failed";
  }
  report.checks.push({ name, status, details: truncate(details) });
  const summaryKey = status === "warning" ? "warnings" : status;
  report.summary[summaryKey] += 1;
  const marker = status === "passed" ? "PASS" : status === "warning" ? "WARN" : "FAIL";
  console.log(`[${marker}] ${name}${details ? ` — ${truncate(details, 300)}` : ""}`);
  return passed;
}

function addInteraction(report, name, passed, details = "", severity = "failure") {
  const status = passed ? "passed" : severity === "warning" ? "warning" : "failed";
  report.interactions.push({ name, status, details: truncate(details) });
  if (!passed) {
    const summaryKey = status === "warning" ? "warnings" : status;
    report.summary[summaryKey] += 1;
  }
  const marker = status === "passed" ? "PASS" : status === "warning" ? "WARN" : "FAIL";
  console.log(`[${marker}] interaction: ${name}${details ? ` — ${truncate(details, 300)}` : ""}`);
}

function attachDiagnostics(page, report) {
  page.on("console", (message) => {
    const item = {
      type: message.type(),
      text: truncate(message.text()),
      location: message.location(),
      page: safeUrl(page.url()),
    };
    if (message.type() === "error") {
      report.diagnostics.consoleErrors.push(item);
    } else if (message.type() === "warning") {
      report.diagnostics.consoleWarnings.push(item);
    }
  });

  page.on("pageerror", (error) => {
    report.diagnostics.pageErrors.push({
      message: truncate(error?.stack || error?.message || error),
      page: safeUrl(page.url()),
    });
  });

  page.on("requestfailed", (request) => {
    const failure = request.failure()?.errorText || "unknown request failure";
    const requestUrl = request.url();
    let hostname = "";
    try {
      hostname = new URL(requestUrl).hostname;
    } catch {
      // Retain an empty hostname for malformed/non-network URLs.
    }
    const expectedAbort =
      /ERR_ABORTED|NS_BINDING_ABORTED|BLOCKED_BY_CLIENT/i.test(failure) ||
      (hostname && !isLoopbackHostname(hostname));
    report.diagnostics.failedRequests.push({
      url: safeUrl(requestUrl),
      method: request.method(),
      resourceType: request.resourceType(),
      failure: truncate(failure, 500),
      expectedAbort,
      page: safeUrl(page.url()),
    });
  });
}

async function installNetworkIsolation(context, report) {
  await context.route("**/*", async (route) => {
    const requestUrl = route.request().url();
    let parsed;
    try {
      parsed = new URL(requestUrl);
    } catch {
      await route.abort("blockedbyclient");
      return;
    }

    if (
      ["data:", "blob:", "about:", "file:", "chrome:", "devtools:"].includes(
        parsed.protocol,
      ) ||
      (["http:", "https:"].includes(parsed.protocol) &&
        isLoopbackHostname(parsed.hostname))
    ) {
      await route.continue();
      return;
    }

    report.diagnostics.blockedExternalRequests.push({
      url: safeUrl(requestUrl),
      method: route.request().method(),
      resourceType: route.request().resourceType(),
    });
    await route.abort("blockedbyclient");
  });
}

async function runtimeFrame(page) {
  await page.locator("body").waitFor({ state: "attached", timeout: timeoutMs });
  const childFrame = page
    .frames()
    .find((frame) => frame !== page.mainFrame() && /\/vendor\/index\.html/.test(frame.url()));
  if (childFrame) {
    await childFrame.locator("body").waitFor({
      state: "attached",
      timeout: timeoutMs,
    });
    return childFrame;
  }
  return page.mainFrame();
}

async function renderedText(frame) {
  return normalizeText(await frame.locator("body").innerText());
}

async function hrefPaths(frame) {
  return frame.locator("a[href]").evaluateAll((anchors, basePath) =>
    anchors.map((anchor) => {
      try {
        const pathname = new URL(anchor.href, window.location.href).pathname.replace(/\/+$/, "");
        return basePath && pathname.startsWith(`${basePath}/`)
          ? pathname.slice(basePath.length)
          : pathname || "/";
      } catch {
        return "";
      }
    }),
    appBasePath,
  );
}

function hasMojibake(text) {
  return /\u00c3.|\u00c2|\u00e2[\u0080-\u00bf]|\ufffd/.test(text);
}

async function detectFrameworkOverlay(frame) {
  const overlaySelectors = [
    "nextjs-portal",
    "[data-nextjs-dialog-overlay]",
    "#webpack-dev-server-client-overlay",
    "vite-error-overlay",
    "[data-vite-dev-id]",
  ];
  for (const selector of overlaySelectors) {
    if (await frame.locator(selector).count()) {
      return selector;
    }
  }
  const text = await renderedText(frame);
  const overlayText =
    /(Unhandled Runtime Error|Internal Server Error|Application error: a client-side exception|Failed to compile)/i.exec(
      text,
    );
  return overlayText?.[0] || "";
}

async function navigate(page, report, name, routePath) {
  const targetUrl = routeUrl(routePath);
  try {
    const response = await page.goto(targetUrl, {
      waitUntil: "domcontentloaded",
      timeout: timeoutMs,
    });
    const responseOkay = Boolean(response && response.status() < 400);
    addCheck(
      report,
      `${name}: HTTP response`,
      responseOkay,
      response ? `${response.status()} ${safeUrl(response.url())}` : "No navigation response",
    );
    await page.waitForTimeout(settleMs);
    const frame = await runtimeFrame(page);
    const browserPath = new URL(page.url()).pathname.replace(/\/+$/, "") || "/";
    const currentPath =
      appBasePath && browserPath.startsWith(`${appBasePath}/`)
        ? browserPath.slice(appBasePath.length)
        : browserPath === appBasePath
          ? "/"
          : browserPath;
    const expectedPath = routePath.replace(/\/+$/, "") || "/";
    addCheck(
      report,
      `${name}: route identity`,
      currentPath === expectedPath,
      `${currentPath} (expected ${expectedPath})`,
    );
    const routeSelector = expectedRouteSelector(routePath);
    const routeView = frame.locator(routeSelector);
    await routeView
      .first()
      .waitFor({ state: "attached", timeout: Math.min(timeoutMs, 10_000) })
      .catch(() => {});
    const mounted = (await routeView.count()) > 0;
    addCheck(
      report,
      `${name}: route view mounted`,
      mounted,
      `${routeSelector} ${mounted ? "is mounted" : "is missing"}`,
    );
    const transitionState = await frame.evaluate(() => {
      const globalProperties = document.querySelector("#__nuxt")?.__vue_app__
        ?.config?.globalProperties;
      return globalProperties?.$pinia?.state?.value?.transition?.transitionState;
    });
    addCheck(
      report,
      `${name}: transition settled`,
      transitionState === "none",
      String(transitionState ?? "unavailable"),
    );
    return frame;
  } catch (error) {
    addCheck(report, `${name}: navigation`, false, error?.stack || error);
    return null;
  }
}

async function waitForInitialLoader(page, report, name) {
  try {
    await page.waitForFunction(
      () => {
        const globalProperties = document.querySelector("#__nuxt")?.__vue_app__
          ?.config?.globalProperties;
        return Boolean(
          globalProperties?.$pinia?.state?.value?.ui?.mainLoader
            ?.progressComplete,
        );
      },
      { timeout: Math.min(timeoutMs, 25_000) },
    );
    await page.waitForTimeout(3_000);
    addCheck(report, `${name}: initial loader completed`, true, "progressComplete");
    return true;
  } catch (error) {
    addCheck(
      report,
      `${name}: initial loader completed`,
      false,
      error?.message || error,
    );
    return false;
  }
}

async function captureScreenshot(page, report, filename) {
  const screenshotPath = path.join(outputDir, filename);
  try {
    await page.screenshot({
      path: screenshotPath,
      fullPage: false,
      animations: "disabled",
      timeout: timeoutMs,
    });
    report.screenshots.push(path.relative(projectRoot, screenshotPath));
    addCheck(report, `screenshot: ${filename}`, true, screenshotPath);
  } catch (error) {
    addCheck(report, `screenshot: ${filename}`, false, error?.message || error);
  }
}

async function checkSharedPageHealth(frame, report, name) {
  const text = await renderedText(frame);
  addCheck(
    report,
    `${name}: meaningful rendered content`,
    text.length >= 100,
    `${text.length} rendered characters`,
  );
  addCheck(
    report,
    `${name}: no encoding corruption`,
    !hasMojibake(text),
    hasMojibake(text) ? "Detected mojibake/replacement characters" : "UTF-8 text is clean",
  );
  const overlay = await detectFrameworkOverlay(frame);
  addCheck(
    report,
    `${name}: no framework error overlay`,
    !overlay,
    overlay || "No overlay detected",
  );
  return text;
}

async function checkHome(frame, page, report, content, profileName) {
  const prefix = `${profileName} home`;
  const text = await checkSharedPageHealth(frame, report, prefix);
  const title = await page.title();
  addCheck(report, `${prefix}: document title`, /Qualyds/i.test(title), title);

  const expectedCopy = [
    content.brand.name,
    normalizeText(content.home.hero),
    content.home.showreelLegend,
    content.home.methodEyebrow,
    content.home.missionEyebrow,
    content.global.allConcepts,
  ];
  const missingCopy = expectedCopy.filter(
    (copy) => !text.includes(normalizeText(copy)),
  );
  addCheck(
    report,
    `${prefix}: core French copy`,
    missingCopy.length === 0,
    missingCopy.length ? `Missing: ${missingCopy.join(" | ")}` : "All key copy found",
  );

  const projectTitles = content.projects.map((project) => project.title);
  const renderedTitles = projectTitles.filter((titleText) => text.includes(titleText));
  addCheck(
    report,
    `${prefix}: ${expectedProjectCount} project titles`,
    renderedTitles.length === expectedProjectCount,
    `${renderedTitles.length}/${expectedProjectCount} titles rendered`,
  );

  const links = new Set(await hrefPaths(frame));
  const linkedConcepts = content.projects.filter((project) =>
    links.has(`/projects/${project.slug}`),
  );
  addCheck(
    report,
    `${prefix}: project route links`,
    linkedConcepts.length === expectedProjectCount,
    `${linkedConcepts.length}/${expectedProjectCount} project links found`,
  );
}

async function exerciseDesktopInteractions(
  page,
  frame,
  report,
  firstProject,
  viewProjectLabel,
) {
  const before = await frame.evaluate((project) => {
    const candidates = Array.from(document.querySelectorAll("*"));
    const titleElement = candidates.find(
      (element) =>
        element.children.length === 0 &&
        element.textContent?.trim() === project.title,
    );
    const movingElement =
      titleElement ||
      document.querySelector("main") ||
      document.querySelector("[class*='home']") ||
      document.querySelector("#__nuxt");
    const projectSection = document.querySelector(
      `section.projectBlock[data-uri="projects/${project.slug}"]`,
    );
    return {
      scrollY: window.scrollY,
      virtualScroll: document.querySelector(".homePage")?.scrollTop ?? null,
      targetOffset: projectSection?.offsetTop ?? null,
      top: movingElement?.getBoundingClientRect().top ?? null,
      transform: movingElement
        ? getComputedStyle(movingElement).transform
        : "none",
    };
  }, firstProject);

  await page.mouse.move(720, 450);
  const targetDelta = Math.max(
    1_100,
    (before.targetOffset ?? 1_400) - (before.virtualScroll ?? 0) - 300,
  );
  await page.mouse.wheel(0, targetDelta);
  await page.waitForTimeout(Math.min(2_500, settleMs + 1_000));

  const after = await frame.evaluate((projectTitle) => {
    const candidates = Array.from(document.querySelectorAll("*"));
    const titleElement = candidates.find(
      (element) =>
        element.children.length === 0 &&
        element.textContent?.trim() === projectTitle,
    );
    const movingElement =
      titleElement ||
      document.querySelector("main") ||
      document.querySelector("[class*='home']") ||
      document.querySelector("#__nuxt");
    return {
      scrollY: window.scrollY,
      virtualScroll: document.querySelector(".homePage")?.scrollTop ?? null,
      top: movingElement?.getBoundingClientRect().top ?? null,
      transform: movingElement
        ? getComputedStyle(movingElement).transform
        : "none",
    };
  }, firstProject.title);

  const scrollChanged = JSON.stringify(before) !== JSON.stringify(after);
  addInteraction(
    report,
    "desktop wheel scroll",
    scrollChanged,
    scrollChanged
      ? `state changed from ${JSON.stringify(before)} to ${JSON.stringify(after)}`
      : "Wheel dispatched, but no measurable scroll/transform change was observed",
    "warning",
  );

  try {
    const marker = await frame.evaluate((project) => {
      const media = document.querySelector(
        `section.projectBlock[data-uri="projects/${project.slug}"] [data-src]`,
      );
      return media?.getBoundingClientRect().toJSON() ?? null;
    }, firstProject);
    if (!marker) throw new Error(`No media marker found for ${firstProject.title}`);
    await page.mouse.move(
      Math.max(1, Math.min(1_439, marker.x + marker.width / 2)),
      Math.max(1, Math.min(899, marker.y + marker.height / 2)),
    );
    await page.waitForTimeout(400);
    const hoverState = await frame.evaluate(() => {
      const globalProperties = document.querySelector("#__nuxt")?.__vue_app__
        ?.config?.globalProperties;
      return {
        hoveringCanvasLink:
          globalProperties?.$pinia?.state?.value?.webgl?.hoveringCanvasLink,
        cursorText: globalProperties?.$pinia?.state?.value?.ui?.cursor?.text,
      };
    });
    const hovered =
      hoverState.hoveringCanvasLink === true &&
      hoverState.cursorText === viewProjectLabel;
    addInteraction(
      report,
      "desktop project hover",
      hovered,
      hovered
        ? `${firstProject.title} activated the WebGL project cursor`
        : JSON.stringify(hoverState),
    );
  } catch (error) {
    addInteraction(
      report,
      "desktop project hover",
      false,
      error?.message || error,
    );
  }
}

async function exerciseMobileClick(
  page,
  frame,
  report,
  firstProject,
  placeholderLabel,
) {
  const expectedPath = `/projects/${firstProject.slug}`;
  const locator = frame.locator(
    `a[href$="${expectedPath}"], a[href$="${expectedPath}/"]`,
  );
  const count = await locator.count();
  let visibleLocator = null;
  for (let index = 0; index < count; index += 1) {
    if (await locator.nth(index).isVisible().catch(() => false)) {
      visibleLocator = locator.nth(index);
      break;
    }
  }

  if (!visibleLocator) {
    addInteraction(
      report,
      "mobile concept click",
      false,
      `No visible ${expectedPath} link was available`,
      "warning",
    );
    return;
  }

  try {
    // The WebGL plane owns pointer input and the matching DOM link deliberately
    // has pointer-events:none. Calling the anchor verifies the same Nuxt router
    // handler without pretending that the DOM overlay receives the touch.
    await visibleLocator.evaluate((element) => element.click());
    await page.waitForURL(
      (url) => {
        const pathname = url.pathname.replace(/\/+$/, "");
        return pathname === expectedPath || pathname.endsWith(expectedPath);
      },
      { timeout: 15_000 },
    );
    await page.waitForFunction(
      () => {
        const globalProperties = document.querySelector("#__nuxt")?.__vue_app__
          ?.config?.globalProperties;
        return (
          document.querySelector(".projectPage") &&
          globalProperties?.$pinia?.state?.value?.transition?.transitionState ===
            "none"
        );
      },
      { timeout: 20_000 },
    );
    await page.waitForTimeout(settleMs);
    const clickedFrame = await runtimeFrame(page);
    const text = await renderedText(clickedFrame);
    const passed =
      text.includes(firstProject.title) &&
      text.includes(placeholderLabel);
    addInteraction(
      report,
      "mobile concept click",
      passed,
      passed
        ? `${firstProject.title} route rendered with the placeholder label`
        : `Navigation completed, but expected detail text was missing`,
    );
  } catch (error) {
    addInteraction(
      report,
      "mobile concept click",
      false,
      error?.stack || error,
    );
  }
}

async function runDesktopSuite(browser, report, content) {
  const profile = viewportProfiles[0];
  const context = await browser.newContext({
    viewport: { width: profile.width, height: profile.height },
    deviceScaleFactor: 1,
    serviceWorkers: "block",
    reducedMotion: "no-preference",
    locale: "fr-FR",
  });
  context.setDefaultTimeout(timeoutMs);
  await installNetworkIsolation(context, report);
  const page = await context.newPage();
  attachDiagnostics(page, report);

  const homeFrame = await navigate(page, report, "desktop home", "/");
  if (homeFrame) {
    await waitForInitialLoader(page, report, "desktop home");
    await checkHome(homeFrame, page, report, content, "desktop");
    await captureScreenshot(page, report, "desktop-home.png");
    await exerciseDesktopInteractions(
      page,
      homeFrame,
      report,
      content.projects[0],
      content.global.viewConcept,
    );
  }

  const listingFrame = await navigate(
    page,
    report,
    "desktop concepts listing",
    "/projects/",
  );
  if (listingFrame) {
    const text = await checkSharedPageHealth(
      listingFrame,
      report,
      "desktop concepts listing",
    );
    const missingTitles = content.projects
      .map((project) => project.title)
      .filter((title) => !text.includes(title));
    addCheck(
      report,
      `desktop projects listing: exactly ${expectedProjectCount} named projects`,
      missingTitles.length === 0,
      missingTitles.length
        ? `Missing ${missingTitles.length}: ${missingTitles.join(", ")}`
        : `All ${expectedProjectCount} names rendered`,
    );
    addCheck(
      report,
      "desktop concepts listing: French introduction",
      text.includes(normalizeText(content.global.projectsIntro)),
      content.global.projectsIntro,
    );
    await captureScreenshot(page, report, "desktop-projects.png");
  }

  for (let index = 0; index < content.projects.length; index += 1) {
    const project = content.projects[index];
    const routePath = `/projects/${project.slug}/`;
    const name = `project ${String(index + 1).padStart(2, "0")} ${project.slug}`;
    const frame = await navigate(page, report, name, routePath);
    if (!frame) {
      continue;
    }
    const text = await renderedText(frame);
    addCheck(
      report,
      `${name}: identity and disclosure`,
      text.includes(project.title) &&
        text.includes(content.global.projectPlaceholderLabel),
      `${project.title} + ${content.global.projectPlaceholderLabel}`,
    );

    const nextProject = content.projects[(index + 1) % content.projects.length];
    const links = new Set(await hrefPaths(frame));
    addCheck(
      report,
      `${name}: next-concept route`,
      links.has(`/projects/${nextProject.slug}`),
      `/projects/${nextProject.slug}`,
    );
  }

  const retiredProjectResponse = await page.request.get(
    routeUrl("/projects/halcyon-hotel/"),
    { failOnStatusCode: false },
  );
  addCheck(
    report,
    "retired project route: HTTP 404",
    retiredProjectResponse.status() === 404,
    `${retiredProjectResponse.status()} /projects/halcyon-hotel/`,
  );

  const studioFrame = await navigate(
    page,
    report,
    "desktop studio",
    "/the-studio/",
  );
  if (studioFrame) {
    const text = await checkSharedPageHealth(
      studioFrame,
      report,
      "desktop studio",
    );
    const missingScenes = content.studio
      .map((scene) => scene.title)
      .filter((title) => !text.includes(title));
    addCheck(
      report,
      "desktop studio: six agency scenes",
      missingScenes.length === 0,
      missingScenes.length
        ? `Missing: ${missingScenes.join(", ")}`
        : "All six scene titles rendered",
    );
    addCheck(
      report,
      "desktop studio: contact identity",
      text.includes(content.brand.email) && text.includes(content.brand.location),
      `${content.brand.email} · ${content.brand.location}`,
    );
    await captureScreenshot(page, report, "desktop-studio.png");
  }

  for (let index = 0; index < content.studio.length; index += 1) {
    const scene = content.studio[index];
    const routePath = `/the-studio/${scene.slug}/`;
    const name = `studio scene ${String(index + 1).padStart(2, "0")} ${scene.slug}`;
    const frame = await navigate(page, report, name, routePath);
    if (!frame) continue;
    const text = await renderedText(frame);
    addCheck(
      report,
      `${name}: scene identity`,
      text.includes(scene.title),
      scene.title,
    );
  }

  await context.close();
}

async function runMobileSuite(browser, report, content) {
  const profile = viewportProfiles[1];
  const context = await browser.newContext({
    viewport: { width: profile.width, height: profile.height },
    deviceScaleFactor: 1,
    serviceWorkers: "block",
    reducedMotion: "no-preference",
    locale: "fr-FR",
    isMobile: true,
    hasTouch: true,
  });
  context.setDefaultTimeout(timeoutMs);
  await installNetworkIsolation(context, report);
  const page = await context.newPage();
  attachDiagnostics(page, report);

  const homeFrame = await navigate(page, report, "mobile home", "/");
  if (homeFrame) {
    await waitForInitialLoader(page, report, "mobile home");
    await checkHome(homeFrame, page, report, content, "mobile");
    const dimensions = await homeFrame.evaluate(() => ({
      innerWidth: window.innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
    }));
    addCheck(
      report,
      "mobile home: no horizontal document overflow",
      dimensions.scrollWidth <= dimensions.innerWidth + 2,
      `${dimensions.scrollWidth}px document / ${dimensions.innerWidth}px viewport`,
    );
    await captureScreenshot(page, report, "mobile-home.png");
    await exerciseMobileClick(
      page,
      homeFrame,
      report,
      content.projects[0],
      content.global.projectPlaceholderLabel,
    );
  }

  await context.close();
}

function finalizeDiagnostics(report) {
  const unique = (items, keyBuilder) => {
    const seen = new Set();
    return items.filter((item) => {
      const key = keyBuilder(item);
      if (seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    });
  };

  report.diagnostics.consoleErrors = unique(
    report.diagnostics.consoleErrors,
    (item) => `${item.page}|${item.text}`,
  );
  report.diagnostics.consoleWarnings = unique(
    report.diagnostics.consoleWarnings,
    (item) => `${item.page}|${item.text}`,
  );
  report.diagnostics.pageErrors = unique(
    report.diagnostics.pageErrors,
    (item) => `${item.page}|${item.message}`,
  );
  report.diagnostics.failedRequests = unique(
    report.diagnostics.failedRequests,
    (item) => `${item.url}|${item.failure}`,
  );
  report.diagnostics.blockedExternalRequests = unique(
    report.diagnostics.blockedExternalRequests,
    (item) => `${item.method}|${item.url}`,
  );

  const actionableFailedRequests = report.diagnostics.failedRequests.filter(
    (item) => !item.expectedAbort,
  );
  addCheck(
    report,
    "runtime: no console errors",
    report.diagnostics.consoleErrors.length === 0,
    `${report.diagnostics.consoleErrors.length} unique console error(s)`,
  );
  addCheck(
    report,
    "runtime: no uncaught page errors",
    report.diagnostics.pageErrors.length === 0,
    `${report.diagnostics.pageErrors.length} unique page error(s)`,
  );
  addCheck(
    report,
    "network: no failed local requests",
    actionableFailedRequests.length === 0,
    `${actionableFailedRequests.length} actionable failure(s)`,
  );
  addCheck(
    report,
    "network: no external requests attempted",
    report.diagnostics.blockedExternalRequests.length === 0,
    `${report.diagnostics.blockedExternalRequests.length} blocked external request(s)`,
  );
}

async function main() {
  if (process.argv.includes("--help") || process.argv.includes("-h")) {
    console.log(`Qualyds terminal-only headless QA

Usage:
  node scripts/headless-qa.cjs

Environment:
  BASE_URL                       Local server URL (default: http://127.0.0.1:3000)
  QA_TIMEOUT_MS                  Per-operation timeout (default: 45000)
  QA_SETTLE_MS                   Post-navigation settle delay (default: 900)
  PLAYWRIGHT_MODULE_DIR          Directory containing playwright/playwright-core
  PLAYWRIGHT_CHROMIUM_EXECUTABLE Explicit Chromium executable fallback

The runner is always headless, blocks every non-loopback request, writes screenshots
and report.json beneath .tmp/qa, and exits nonzero when required checks fail.`);
    return;
  }

  const parsedBaseUrl = new URL(baseUrl);
  if (
    !["http:", "https:"].includes(parsedBaseUrl.protocol) ||
    !isLoopbackHostname(parsedBaseUrl.hostname)
  ) {
    throw new Error(
      `BASE_URL must use localhost, 127.0.0.1, or ::1; received ${safeUrl(baseUrl)}.`,
    );
  }

  fs.mkdirSync(outputDir, { recursive: true });
  const content = loadAgencyContent();
  const { playwright, moduleSource } = loadPlaywright();
  const report = createReport(moduleSource);
  let browser;

  try {
    const launch = await launchBrowser(playwright.chromium);
    browser = launch.browser;
    report.browserExecutable = launch.executable;
    report.usedExecutableFallback = launch.usedExecutableFallback;
    if (launch.initialLaunchError) {
      report.initialLaunchError = launch.initialLaunchError;
    }

    console.log(`Flow: app loads -> localized content renders -> routes and primary interactions respond.`);
    console.log(`BASE_URL=${baseUrl}`);
    console.log(`Playwright=${moduleSource}`);
    console.log(`Chromium=${launch.executable}`);

    await runDesktopSuite(browser, report, content);
    await runMobileSuite(browser, report, content);
    finalizeDiagnostics(report);
  } catch (error) {
    addCheck(report, "QA runner completed", false, error?.stack || error);
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
    }
    report.finishedAt = new Date().toISOString();
    fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  }

  console.log(
    `QA result: ${report.summary.passed} passed, ${report.summary.failed} failed, ${report.summary.warnings} warnings.`,
  );
  console.log(`Report: ${reportPath}`);
  if (report.summary.failed > 0) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error?.stack || error);
  process.exitCode = 1;
});
