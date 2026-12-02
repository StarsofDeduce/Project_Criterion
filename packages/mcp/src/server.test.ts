import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { handleJsonRpcMessage } from './server.js';

describe('@criterion/mcp minimal server', () => {
  let tmpHome: string;
  let tmpWork: string;
  const origHome = process.env.CRITERION_HOME;

  beforeEach(() => {
    tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'criterion-mcp-home-'));
    tmpWork = fs.mkdtempSync(path.join(os.tmpdir(), 'criterion-mcp-work-'));
    process.env.CRITERION_HOME = tmpHome;
  });

  afterEach(() => {
    if (origHome === undefined) delete process.env.CRITERION_HOME;
    else process.env.CRITERION_HOME = origHome;
    fs.rmSync(tmpHome, { recursive: true, force: true });
    fs.rmSync(tmpWork, { recursive: true, force: true });
  });

  it('exposes exactly 3 minimal meta-tools and supports tier control + status + evaluate', async () => {
    const init = await handleJsonRpcMessage({ jsonrpc: '2.0', id: 1, method: 'initialize' });
    assert.equal((init?.result as { serverInfo: { name: string } }).serverInfo.name, 'criterion-mcp');

    const listed = await handleJsonRpcMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    const tools = (listed?.result as { tools: Array<{ name: string }> }).tools;
    assert.deepEqual(
      tools.map((t) => t.name),
      ['criterion_status', 'criterion_evaluate', 'criterion_control'],
    );

    const ctrl = await handleJsonRpcMessage({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'criterion_control',
        arguments: { action: 'set_tier', tier: 'strict', cwd: tmpWork },
      },
    });
    assert.equal((ctrl?.result as { isError?: boolean }).isError, undefined);

    const status = await handleJsonRpcMessage({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'criterion_status', arguments: { cwd: tmpWork } },
    });
    const statusJson = JSON.parse(
      (status?.result as { content: Array<{ text: string }> }).content[0]!.text,
    );
    assert.equal(statusJson.configuredTier, 'strict');
    assert.equal(statusJson.effectiveTier, 'strict');

    const evalRes = await handleJsonRpcMessage({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: {
        name: 'criterion_evaluate',
        arguments: {
          cwd: tmpWork,
          event: 'pre_tool_use',
          command: 'git commit -m "fix"',
        },
      },
    });
    const evalJson = JSON.parse(
      (evalRes?.result as { content: Array<{ text: string }> }).content[0]!.text,
    );
    assert.equal(evalJson.overallAction, 'block');
  });
});
