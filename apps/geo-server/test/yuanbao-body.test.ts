import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium, type Browser, type Page } from 'playwright';
import { askWeb } from '../../../packages/shared/web/index.js';
import { readYuanbaoAnswer } from '../../../packages/shared/web/yuanbao-answer.js';
import { loadChatPage, yuanbao } from '../../../packages/shared/testing/web-pages.js';

let browser: Browser;
before(async () => { browser = await chromium.launch({ headless: process.env.TEST_HEADED !== '1' }); });
after(async () => { await browser?.close(); });

const preview = '正在核对资料，稍后会补充完整的回答和示例，请稍候。';
const finalText = '模拟实验结束。三组样本均出现了预期的颜色变化。';
type Scenario = 'preview' | 'generating' | 'multiple' | 'no-toolbar' | 'replaced';

async function fixture(scenario: Scenario, run: (page: Page) => Promise<void>) {
  const page = await browser.newPage({ offline: true });
  try {
    await loadChatPage(page, yuanbao);
    await page.evaluate(({ scenario, preview, finalText }) => {
      // The inline handler creates a normal turn. Change it synchronously before
      // the first adapter poll, without submitting anything outside this fixture.
      document.querySelector('#yuanbao-send-btn')!.addEventListener('click', () => {
        const turn = document.querySelector('.agent-chat__list__item--ai')!;
        const speech = turn.querySelector('.agent-chat__conv--ai__speech_show')!;
        const toolbar = turn.querySelector('.agent-chat__conv--ai__toolbar')!;
        if (scenario === 'multiple') {
          turn.insertAdjacentHTML('afterbegin',
            '<div class="agent-chat__conv--ai__think"><div class="hyc-content-md hyc-content-md-done">思考过程</div></div>');
          speech.innerHTML =
            '<div class="hyc-content-md hyc-content-md-done">第一段</div>' +
            '<div class="hyc-content-md hyc-content-md-done"><div class="hyc-content-md hyc-content-md-done">第二段</div></div>' +
            '<div class="hyc-content-md hyc-content-md-done">第一段</div>';
          return;
        }
        speech.firstElementChild!.textContent = preview;
        if (scenario === 'replaced') {
          const source = document.createElement('button');
          source.className = 'ToolbarSearchGuid_searchGuidTool';
          source.innerText = '查看资料';
          source.onclick = () => {
            speech.firstElementChild!.textContent = finalText;
            document.getElementById('drawer')!.hidden = false;
          };
          turn.append(source);
          return;
        }
        if (scenario === 'generating') {
          turn.insertAdjacentHTML('beforeend', '<button aria-label="停止生成">停止生成</button>');
        } else {
          toolbar.remove();
        }
        if (scenario === 'no-toolbar') return;
        document.addEventListener('fixture-finished', () => {
          speech.firstElementChild!.textContent = finalText;
          turn.querySelector('[aria-label="停止生成"]')?.remove();
          if (!toolbar.isConnected) turn.append(toolbar);
        }, { once: true });
      });
    }, { scenario, preview, finalText });
    await run(page);
    assert.equal(await page.locator('body').getAttribute('data-sent'), '1');
  } finally {
    await page.context().close();
  }
}

for (const scenario of ['preview', 'generating'] as const) {
  test(scenario === 'preview'
    ? '元宝先出现 25 字已完成预告，等待正文替换并出现整轮复制栏'
    : '元宝已有复制栏但仍可停止生成，等待最终正文', async () => {
    await fixture(scenario, async page => {
      const pending = askWeb('yuanbao', page, '模拟实验结果如何？', AbortSignal.timeout(12_000));
      await page.getByText(preview, { exact: true }).waitFor({ timeout: 5000 });
      // A slow stream can be silent longer than a normal body stability check.
      await page.waitForTimeout(2300);
      await page.evaluate(() => { document.dispatchEvent(new Event('fixture-finished')); });
      const result = await pending;
      assert.equal(result.answer_status, 'completed', result.error ?? '');
      assert.equal(result.answer, finalText);
      assert.equal(result.search_status, 'unverified');
    });
  });
}

test('元宝保留按序重复的段落、嵌套块只读一次且排除思考和工具栏', async () => {
  await fixture('multiple', async page => {
    const result = await askWeb('yuanbao', page, '请给出三个示例。', AbortSignal.timeout(8000));
    assert.equal(result.answer_status, 'completed', result.error ?? '');
    assert.equal(result.answer, '第一段\n\n第二段\n\n第一段');
  });
});

test('元宝提取来源时预告被替换，必须重新读取最终正文', async () => {
  await fixture('replaced', async page => {
    const result = await askWeb('yuanbao', page, '模拟实验结果如何？', AbortSignal.timeout(12_000));
    assert.equal(result.answer_status, 'completed');
    assert.equal(result.answer, finalText);
    assert.equal(result.search_evidence, 'source_panel');
    assert.equal(result.sources.length, 1);
  });
});

test('元宝隐藏的已完成旧块或首段完成均不能代表整轮完成', async () => {
  const page = await browser.newPage({ offline: true });
  try {
    await page.setContent('<section id="turn"><div class="agent-chat__toolbar">' +
      '<button class="agent-chat__question-toolbar__copy-wrapper">复制</button></div>' +
      '<div class="hyc-content-md" id="body"><div class="hyc-content-md-done" hidden>旧块</div>生成中</div></section>');
    const read = () => readYuanbaoAnswer(page, page.locator('#turn'));
    assert.deepEqual(await read(), { text: '生成中', complete: false });
    await page.locator('#body').evaluate(el => {
      el.innerHTML = '<div class="hyc-content-md-done">第一段</div><div class="hyc-content-md">第二段</div>';
    });
    assert.equal((await read()).complete, false);
  } finally {
    await page.context().close();
  }
});

test('元宝只有预告完成标记，始终无复制栏，超时返回已有片段', async () => {
  await fixture('no-toolbar', async page => {
    const deadline = new AbortController();
    const pending = askWeb('yuanbao', page, '模拟实验结果如何？', deadline.signal);
    await page.getByText(preview, { exact: true }).waitFor({ timeout: 5000 });
    await page.waitForTimeout(2300);
    deadline.abort();
    const result = await pending;
    assert.equal(result.answer_status, 'partial');
    assert.equal(result.error, 'timeout');
    assert.equal(result.answer, preview);
    assert.equal(result.search_status, 'unverified');
  });
});
