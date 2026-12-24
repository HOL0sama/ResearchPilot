const {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  protocol,
  session,
  shell,
  Menu,
  nativeTheme,
  Tray,
} = require("electron");
const { spawn } = require("node:child_process");
const readline = require("node:readline");
const path = require("node:path");
const fs = require("node:fs");
const root = path.resolve(__dirname, "..");
const home = "pilot://app/";
const icon = path.join(__dirname, "pilot.ico");
const testing = process.env.RP_TEST === "1" && process.env.RESEARCHPILOT_HOME;
if (testing) app.setPath("userData", testing);
app.setName("ResearchPilot");
app.setAppUserModelId("ResearchPilot.Desktop");
protocol.registerSchemesAsPrivileged([
  {
    scheme: "pilot",
    privileges: { standard: true, secure: true, supportFetchAPI: true },
  },
]);
let win,
  tray,
  child,
  quitting = false,
  stopping = false,
  serial = 0;
const pending = new Map();
const log = (line) => {
  try {
    fs.appendFileSync(
      path.join(app.getPath("userData"), "desktop.log"),
      new Date().toISOString() + " " + line + "\n",
    );
  } catch {}
};
function show() {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}
function worker() {
  return new Promise((resolve, reject) => {
    const python = app.isPackaged
      ? path.join(process.resourcesPath, "python", "python.exe")
      : process.env.RP_PYTHON || "python";
    child = spawn(python, ["-B", "-u", path.join(root, "desktop_worker.py")], {
      cwd: root,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" },
    });
    const timeout = setTimeout(() => reject(Error("后台启动超时")), 45000);
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", log);
    child.on("error", reject);
    child.stdin.on("error", (e) => log(e.message));
    child.on("close", (code) => {
      clearTimeout(timeout);
      for (const [, entry] of pending) entry.reject(Error("后台已退出"));
      pending.clear();
      child = null;
      if (!quitting) {
        const reason =
          "本地研究服务意外退出（" +
          code +
          "）。日志位置：" +
          app.getPath("userData");
        if (win) {
          dialog.showErrorBox("ResearchPilot", reason);
          app.quit();
        } else reject(Error(reason));
      }
    });
    readline
      .createInterface({ input: child.stdout, crlfDelay: Infinity })
      .on("line", (line) => {
        let data;
        try {
          data = JSON.parse(line);
        } catch {
          log("Unexpected worker output");
          return;
        }
        if (data.ready) {
          clearTimeout(timeout);
          resolve();
          return;
        }
        const entry = pending.get(data.id);
        if (entry) {
          pending.delete(data.id);
          entry.resolve(data);
        }
      });
  });
}
function ask(path, method = "GET", body = "") {
  return new Promise((resolve, reject) => {
    if (!child || quitting) return reject(Error("服务不可用"));
    const id = ++serial;
    pending.set(id, { resolve, reject });
    child.stdin.write(
      JSON.stringify({ path, method, body, id }) + "\n",
      (err) => {
        if (err) {
          pending.delete(id);
          reject(err);
        }
      },
    );
  });
}
const assets = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/assets/app.js", ["app.js", "application/javascript"]],
  ["/assets/style.css", ["style.css", "text/css"]],
]);
async function handle(req) {
  const u = new URL(req.url);
  if (u.host !== "app") return new Response(null, { status: 403 });
  const headers = {
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy":
      "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'",
  };
  if (assets.has(u.pathname) && req.method === "GET") {
    const [file, mime] = assets.get(u.pathname);
    return new Response(
      await fs.promises.readFile(path.join(root, "web", file)),
      { headers: { ...headers, "Content-Type": mime } },
    );
  }
  if (
    !u.pathname.startsWith("/api/") ||
    !["GET", "POST"].includes(req.method) ||
    req.headers.get("x-pilot") !== "1"
  )
    return new Response(null, { status: 403 });
  try {
    const result = await ask(
      u.pathname + u.search,
      req.method,
      req.method === "POST" ? await req.text() : "",
    );
    return new Response(result.body, {
      status: result.status,
      headers: { ...headers, "Content-Type": result.mime },
    });
  } catch (e) {
    return new Response(null, { status: 503 });
  }
}
function nativeAction(channel, fn) {
  ipcMain.handle(channel, (evt, ...args) => {
    if (
      evt.sender !== win.webContents ||
      evt.senderFrame !== win.webContents.mainFrame ||
      evt.senderFrame.url !== home
    )
      throw Error("Invalid caller");
    return fn(...args);
  });
}
async function main() {
  const themeFile = path.join(app.getPath("userData"), "appearance.txt");
  let theme = "light";
  try {
    if (fs.readFileSync(themeFile, "utf8").trim() === "dark") theme = "dark";
  } catch (e) {
    if (e.code !== "ENOENT") log(e.message);
  }
  const background = () =>
    nativeTheme.shouldUseDarkColors ? "#0e151c" : "#f5f7f9";
  nativeTheme.themeSource = theme;
  nativeAction("appearance", (choice) => {
    if (choice !== "dark" && choice !== "light") throw Error("Unknown theme");
    nativeTheme.themeSource = choice;
    win.setBackgroundColor(background());
    try {
      fs.writeFileSync(themeFile, choice, "utf8");
      return true;
    } catch (e) {
      log(e.message);
      return false;
    }
  });
  await worker();
  session.defaultSession.setPermissionRequestHandler((_web, _perm, done) =>
    done(false),
  );
  session.defaultSession.setPermissionCheckHandler(() => false);
  protocol.handle("pilot", handle);
  nativeAction("choose-source", async (kind) => {
    if (!["folder", "document"].includes(kind)) return;
    const file = kind === "document";
    const r = await dialog.showOpenDialog(win, {
      title: file ? "选择研究文档" : "选择本地文件夹",
      properties: [file ? "openFile" : "openDirectory"],
      filters: file
        ? [{ name: "PDF 与 Markdown", extensions: ["pdf", "md", "markdown"] }]
        : [],
    });
    if (!r.canceled) return r.filePaths[0];
  });
  nativeAction("export-project", async (id, ext, name) => {
    if (!Number.isSafeInteger(id) || id < 1 || !["json", "md"].includes(ext))
      return;
    const r = await dialog.showSaveDialog(win, {
      title: "导出项目资料",
      defaultPath: String(name).replace(/[\\/:*?"<>|]/g, "_") + "." + ext,
      filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
    });
    if (r.canceled) return false;
    const data = await ask("/api/project/" + id + "?export=" + ext);
    if (data.status !== 200) throw Error("导出项目失败");
    await fs.promises.writeFile(r.filePath, data.body, "utf8");
    return true;
  });
  Menu.setApplicationMenu(null);
  win = new BrowserWindow({
    title: "ResearchPilot",
    width: 1390,
    height: 920,
    minWidth: 900,
    minHeight: 620,
    backgroundColor: background(),
    show: false,
    icon,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
    },
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url))
      shell.openExternal(url).catch((e) => log(e.message));
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.webContents.on("context-menu", (_e, { isEditable, selectionText }) => {
    if (isEditable || selectionText)
      Menu.buildFromTemplate(
        (isEditable
          ? ["undo", "redo", "cut", "copy", "paste", "selectAll"]
          : ["copy"]
        ).map((role) => ({ role })),
      ).popup({ window: win });
  });
  win.once("ready-to-show", show);
  win.on("closed", () => {
    win = null;
    app.quit();
  });
  tray = new Tray(icon);
  tray.setToolTip("ResearchPilot · 个人科研工作台");
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "显示工作台", click: show },
      { label: "隐藏到托盘，继续同步", click: () => win.hide() },
      { type: "separator" },
      { label: "退出 ResearchPilot", click: () => app.quit() },
    ]),
  );
  tray.on("click", show);
  await win.loadURL(home);
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", show);
  app.on("before-quit", (e) => {
    quitting = true;
    if (!child) return;
    e.preventDefault();
    if (stopping) return;
    stopping = true;
    tray?.destroy();
    const current = child;
    const timer = setTimeout(() => current.kill(), 5000);
    current.once("close", () => {
      clearTimeout(timer);
      app.quit();
    });
    current.stdin.end();
  });
  app
    .whenReady()
    .then(main)
    .catch((err) => {
      log(err.stack);
      dialog.showErrorBox("ResearchPilot 启动失败", String(err.message));
      app.quit();
    });
}
