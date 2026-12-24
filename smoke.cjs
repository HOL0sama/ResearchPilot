// Run against a disposable application directory, never the personal library.
const { _electron } = require("playwright-core");
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os"),
  assert = require("node:assert/strict");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pilot-smoke-"));
const exe = path.resolve("dist/ResearchPilot/ResearchPilot.exe");
const env = {
  ...process.env,
  RESEARCHPILOT_HOME: dir,
  RP_TEST: "1",
};
fs.writeFileSync(path.join(dir, "test.md"), "# 实验记录\n\n带外预测误差 test");
const seed =
  "import db,library,test_ai;db.init();\nwith db.database() as con: library.store(con,dict(key='test',title='Seismic diffusion test',authors=['Test'],date='2026',venue='Example',url='https://example.org',pdf='',abstract=test_ai.item['abstract'],kind='preprint',ids=['test'],extra=[]),'arXiv',[dict(id=1,name='test')],[],True)";
require("node:child_process").execFileSync("python", ["-c", seed], { env });
require("node:child_process").execFileSync(
  "python",
  [
    "-c",
    "import db,screening,test_ai\nwith db.database() as c: screening.stage(c,test_ai.item,'arXiv',[],False)",
  ],
  { env },
);
const calls = [];
const mock = require("node:http").createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  const message = JSON.parse(body);
  calls.push(message);
  const answer = message.messages[1].content.includes("Connection test")
    ? { ok: true }
    : message.messages[0].content.includes('"connection"')
      ? {
          connection: "project matched",
          conflicts: "project caveat",
          experiment: "compare baselines",
          refs: ["E1"],
        }
      : {
          summary: "Mock summary",
          method: "test",
          innovation: "test",
          limitations: "test",
          improvements: "test",
          rationale: "test",
          scores: { novelty: 9, rigor: 8, usefulness: 8, reproduction: 8 },
          evidence: [
            { source: "A", quote: "The method adds an observation constraint" },
          ],
          experiments: [],
        };
  res.setHeader("Content-Type", "application/json");
  res.end(
    JSON.stringify({
      choices: [{ message: { content: JSON.stringify(answer) } }],
    }),
  );
});
let b, t;
async function boot() {
  b = await _electron.launch({
    executablePath: exe,
    args: [],
    env,
    timeout: 25000,
  });
  t = await b.firstWindow({ timeout: 15000 });
  // Use the actual Electron theme rather than Playwright's forced light mode.
  await t.emulateMedia({ colorScheme: null });
  await t.waitForSelector("article", { timeout: 8000 });
  assert.equal(t.url(), "pilot://app/");
  const actual = await t.evaluate(
    async () =>
      (await (await fetch("/api/all", { headers: { "X-Pilot": "1" } })).json())
        .home,
  );
  assert.equal(actual, dir);
}
async function stop() {
  await b.close();
  b = null;
}
(async () => {
  try {
    await boot();
    await b.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows()[0];
      window.hide();
      window.show();
    });
    assert.equal(
      await b.evaluate(
        ({ BrowserWindow }) =>
          BrowserWindow.getAllWindows().length === 1 &&
          BrowserWindow.getAllWindows()[0].isVisible(),
      ),
      true,
    );
    const errs = [];
    t.on("pageerror", (err) => errs.push(String(err)));
    t.on("response", (r) => {
      if (r.status() >= 400) errs.push(r.url() + " " + r.status());
    });
    t.setDefaultTimeout(4500);
    const click = async (s) => t.getByText(s, { exact: true }).first().click();
    const input = async (n, value) =>
      t
        .locator('[name="' + n + '"]')
        .first()
        .fill(value);
    const wait = async (s) => t.getByText(s, { exact: true }).first().waitFor();
    const checkTheme = async (dark) => {
      const name = dark ? "暗色" : "浅色";
      await t.getByRole("button", { name, pressed: true }).waitFor();
      assert.equal(
        await b.evaluate(({ nativeTheme }) => nativeTheme.themeSource),
        dark ? "dark" : "light",
      );
      assert.equal(
        await t
          .locator("html")
          .evaluate((el) => getComputedStyle(el).backgroundColor),
        dark ? "rgb(14, 21, 28)" : "rgb(245, 247, 249)",
      );
    };
    await checkTheme(false);
    await click("暗色");
    await checkTheme(true);
    await click("浅色");
    await checkTheme(false);
    await click("暗色");
    await checkTheme(true);

    await click("创建第一个项目");
    await input("name", "测试项目");
    await t.keyboard.press("Control+Shift+L");
    await checkTheme(false);
    await t.keyboard.press("Control+Shift+L");
    await checkTheme(true);
    assert.equal(await t.locator('[name="name"]').inputValue(), "测试项目");
    assert.equal(
      await t
        .locator(".dialog")
        .evaluate((el) => getComputedStyle(el).backgroundColor),
      "rgb(24, 35, 44)",
    );
    await click("保存项目");
    await click("导入资料");
    await t.selectOption("[name=mode]", "docs");
    await b.evaluate(
      ({ dialog }, file) => {
        dialog.showOpenDialog = async () => ({
          canceled: false,
          filePaths: [file],
        });
      },
      path.join(dir, "test.md"),
    );
    await click("选择文档");
    await t.waitForFunction(() =>
      document.querySelector("[name=path]").value.endsWith("test.md"),
    );
    await click("预览资料");
    await click("关联并保存 1 项");
    await click("test.md");
    await click("基于此片段写记录");
    await input("payload", "observed");
    await click("保存记录");
    await click("查看来源 #1");
    await t.getByRole("button", { name: "关闭" }).click();
    await click("论文雷达");
    await click("Seismic diffusion test");
    await input("note", "read this");
    await click("保存阅读记录");
    await click("研究项目");
    const saved = path.join(dir, "导出.json");
    await b.evaluate(({ dialog }, file) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
    }, saved);
    await click("导出");
    await click("JSON");
    await wait("项目资料已导出");
    assert.equal(
      JSON.parse(fs.readFileSync(saved, "utf8")).entries[0].payload,
      "observed",
    );
    await click("阅读历史");
    await wait("read this");
    await t.getByTitle("项目设置").click();
    await t.selectOption("[name=cloud_mode]", "review");
    await click("保存项目");
    await new Promise((resolve) => mock.listen(0, "127.0.0.1", resolve));
    await t.locator("nav button").nth(4).click();
    await click("更改模型");
    await t
      .getByLabel("API 地址")
      .fill("http://127.0.0.1:" + mock.address().port + "/v1");
    await t.getByLabel("模型 ID").fill("local-test");
    await t.getByLabel("认证方式").selectOption("none");
    await click("保存配置");
    await wait("配置已保存");
    await click("测试已保存的连接");
    await wait("连接成功 · local-test");
    await click("入库队列");
    await click("手动初评入库");
    await wait("分析完成，已收入论文库");
    await click("高质量论文");
    await click("Seismic diffusion study");
    await click("选择项目证据");
    await t
      .locator(".scrollbox label")
      .filter({ hasText: "observed" })
      .locator("input")
      .check();
    await click("确认发送并分析");
    await wait("project matched");
    assert.equal(calls.length, 3);
    assert.ok(calls[2].messages[1].content.includes("observed"));
    assert.ok(!calls[2].messages[1].content.includes("read this"));
    await t.getByRole("button", { name: "关闭" }).click();
    await click("研究项目");
    await click("关联分析");
    await wait("project matched");
    await t.locator("nav button").nth(4).click();
    await click("批量分析");
    await wait("1 篇待分析");
    await click("开始批量分析");
    await click("暂停分析");
    await wait("已暂停");
    await t.locator("nav button").nth(2).click();
    await click("现在生成");
    await wait("Seismic diffusion test");
    await click("全部已读");
    await click("订阅设置");
    await input("term", "Test Lee");
    await click("添加关注");
    await wait("作者 · Test Lee");
    await stop();
    env.RP_TEST_WORKER="1";
    await boot();
    await checkTheme(true);
    await t.locator("nav button").nth(4).click();
    await wait("已暂停");
    await click("继续分析");
    await click("论文雷达");
    await t.locator("nav button").nth(4).click();
    await click("批量分析");
    await wait("已结束");
    await t.getByText("已保存 1 篇报告。", { exact: false }).waitFor();
    assert.equal(await t.locator(".batch progress").getAttribute("value"), "1");
    await t.locator(".batchRow button").first().click();
    await wait("Mock summary");
    await t.getByRole("button", {name:"关闭"}).click();
    await click("研究项目");
    await wait("observed");

    await click("论文雷达");
    assert.equal(
      await t.evaluate(() => document.body.scrollWidth <= innerWidth),
      true,
    );
    assert.deepEqual(errs, []);
    console.log("Electron UI + appearance + import + export + restart + batch PASS");
  } finally {
    mock.close();
    if (b) await stop();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
