import assert from 'node:assert/strict';
import { Console } from 'node:console';
import { writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { Writable } from 'node:stream';
import { json } from 'node:stream/consumers';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import express from 'express';
import { newDb } from 'pg-mem';
import { chromium } from 'playwright';
import request from 'supertest';

const require = createRequire(import.meta.url);
const MAX_OUTPUT = 16 * 1024;
const bounded = (value, limit = 4000) => String(value).slice(0, limit);
const errorText = (error) => bounded(error?.message ?? error);
const fixtureExports = {
  './db.js': ['pool', 'withDatabaseClient'],
  './auth.js': ['hashPassword', 'comparePassword', 'signToken', 'verifyToken'],
  './users.js': ['insertUser', 'findUserByEmail'],
};

async function compile(code, spec, backend) {
  const tail = backend
    ? `\nexport { ${spec.entryPoint} as __candidate };`
    : `\nimport * as __practiceReact from 'react';\nimport { createRoot as __practiceCreateRoot } from 'react-dom/client';\nglobalThis.IS_REACT_ACT_ENVIRONMENT = true;\nglobalThis.__test = { React: __practiceReact, createRoot: __practiceCreateRoot };\nglobalThis.__candidate = ${spec.entryPoint ?? 'null'};`;
  const source = spec.syntax === 'html' || spec.syntax === 'css' ? '' : code;
  const result = await build({
    stdin: {
      contents: source + tail,
      sourcefile: 'candidate.' + spec.syntax,
      loader: spec.syntax === 'tsx' ? 'tsx' : spec.syntax === 'jsx' ? 'jsx' : 'js',
      resolveDir: '/opt/runner',
    },
    bundle: true,
    write: false,
    platform: backend ? 'node' : 'browser',
    format: backend ? 'esm' : 'iife',
    target: backend ? 'node22' : 'chrome120',
    jsx: 'automatic',
    logLevel: 'silent',
    define: { 'process.env.NODE_ENV': '"development"' },
    plugins: [
      {
        name: 'scaffold-dependencies',
        setup(builder) {
          builder.onResolve({ filter: /.*/ }, (args) => {
            if (!args.importer.includes('candidate.')) return;
            if (backend && Object.hasOwn(fixtureExports, args.path))
              return { path: args.path, namespace: 'fixture' };
            if (backend && args.path === 'axios') return { path: 'axios', namespace: 'fixture' };
            if (backend && args.path === 'express')
              return { path: require.resolve('express'), external: true };
            if (
              !backend &&
              [
                'react',
                'react/jsx-runtime',
                'react/jsx-dev-runtime',
                'react-dom',
                'react-dom/client',
              ].includes(args.path)
            )
              return;
            return {
              errors: [
                {
                  text: `Import ${JSON.stringify(args.path)} is not provided in this exercise sandbox.`,
                },
              ],
            };
          });
          builder.onLoad({ filter: /.*/, namespace: 'fixture' }, (args) => ({
            contents:
              args.path === 'axios'
                ? 'export default globalThis.__fixtures.axios;'
                : fixtureExports[args.path]
                    .map((name) => `export const ${name} = globalThis.__fixtures.${name};`)
                    .join('\n'),
            loader: 'js',
          }));
        },
      },
    ],
  });
  return result.outputFiles[0].text;
}

async function gradeSubmission(request) {
  const started = performance.now();
  let stdout = '',
    browser,
    failure;
  const append = (text) => {
    if (stdout.length < MAX_OUTPUT) stdout += bounded(text, MAX_OUTPUT - stdout.length);
  };
  const capture = new Writable({
    write(chunk, _encoding, done) {
      append(String(chunk));
      done();
    },
  });
  globalThis.console = new Console({ stdout: capture });
  const results = [];
  try {
    const spec = request.spec;
    const backend = request.problemId.startsWith('backend-');
    const mode = request.mode;
    const tests = mode === 'example' ? spec.cases.slice(0, 1) : spec.cases;
    const compiled = await compile(request.code, spec, backend);
    if (!backend)
      browser = await chromium.launch({ executablePath: '/usr/bin/chromium', timeout: 5000 });
    for (let index = 0; index < tests.length; index++) {
      const test = tests[index];
      const result = {
        name: test.name,
        input: bounded(test.input),
        expected: bounded(test.expected),
      };
      try {
        let checked;
        if (backend) {
          const path = `/work/candidate-${index}.mjs`;
          await writeFile(path, compiled, { flag: 'wx', mode: 0o600 });
          checked = await gradeBackendCase(
            spec,
            test,
            async () => (await import(pathToFileURL(path).href)).__candidate,
          );
        } else {
          const fixture = createFrontendFixture(spec, test.variant);
          const context = await browser.newContext({
            viewport: { width: fixture.width, height: 800 },
            serviceWorkers: 'block',
          });
          await context.route('**/*', (route) => route.abort());
          const page = await context.newPage();
          page.on('console', (entry) => append(entry.text() + '\n'));
          page.setDefaultTimeout(1800);
          try {
            const html =
              spec.syntax === 'html' ? `<div id="root">${request.code}</div>` : fixture.html;
            await page.setContent(
              '<!doctype html><html><head></head><body>' + html + '</body></html>',
              { waitUntil: 'domcontentloaded' },
            );
            await page.addStyleTag({
              content: 'html,body{margin:0}button{box-sizing:border-box}' + (fixture.css ?? ''),
            });
            if (spec.syntax === 'css') await page.addStyleTag({ content: request.code });
            await page.addScriptTag({ content: compiled });
            checked = await page.evaluate(gradeFrontendCase, {
              ...test,
              check: spec.check,
              unchanged: spec.unchanged,
              newArray: spec.newArray,
            });
          } finally {
            await context.close();
          }
        }
        Object.assign(result, checked);
      } catch (error) {
        Object.assign(result, {
          passed: false,
          error: errorText(error),
        });
      }
      if (typeof result.actual === 'string') result.actual = bounded(result.actual);
      results.push(result);
    }
  } catch (error) {
    failure = errorText(error);
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
  return {
    cases: results,
    stdout: bounded(stdout, MAX_OUTPUT),
    durationMs: Math.round(performance.now() - started),
    ...(failure !== undefined && { error: failure }),
  };
}

async function gradeFrontendCase({ check: source, variant, args, value, unchanged, newArray }) {
  const candidate = globalThis.__candidate;
  const { React, createRoot } = globalThis.__test;
  const eq = (actual, expected, message = 'Unexpected result') => {
    const normalize = (item) =>
      Array.isArray(item)
        ? item.map(normalize)
        : item && typeof item === 'object'
          ? Object.fromEntries(
              Object.keys(item)
                .sort()
                .map((key) => [key, normalize(item[key])]),
            )
          : item;
    if (JSON.stringify(normalize(actual)) !== JSON.stringify(normalize(expected)))
      throw new Error(
        `${message}: expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`,
      );
  };
  const check = (condition, message) => {
    if (!condition) throw new Error(message);
  };
  const near = (actual, expected, message) =>
    check(
      Math.abs(actual - expected) <= 1.5,
      `${message}: expected ${expected}, received ${actual}`,
    );
  const deferred = () => {
    let resolve, reject;
    const promise = new Promise((yes, no) => {
      resolve = yes;
      reject = no;
    });
    return { promise, resolve, reject };
  };
  const rootElement = document.getElementById('root');
  let root;
  const act = React.act;
  const mount = async (props) => {
    root ??= createRoot(rootElement);
    await act(async () => root.render(React.createElement(candidate, props)));
  };
  const unmount = async () => {
    if (root) await act(async () => root.unmount());
    root = null;
  };
  const click = async (element) => {
    check(element, 'Expected a clickable control');
    await act(async () =>
      element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })),
    );
  };
  const input = async (element, text) => {
    check(element, 'Expected an input control');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(element, text);
      element.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  const text = () => rootElement.textContent.trim();
  const all = (selector) => [...rootElement.querySelectorAll(selector)];
  const button = (label) => all('button').find((element) => element.textContent.trim() === label);
  try {
    if (args) {
      check(typeof candidate === 'function', 'The requested function is missing');
      const before = JSON.stringify(args);
      const actual = await candidate(...args);
      eq(actual, value);
      if (unchanged) eq(JSON.stringify(args), before, 'Input was mutated');
      if (newArray) check(actual !== args[0], 'Return a new array, not the input array');
      return { actual: JSON.stringify(actual), passed: true };
    }
    if (!source) throw new Error('No behavioral check exists for this exercise.');
    const helpers = {
      candidate,
      variant,
      eq,
      check,
      near,
      deferred,
      rootElement,
      act,
      mount,
      unmount,
      click,
      input,
      text,
      all,
      button,
    };
    const bind = new Function(...Object.keys(helpers), `return (${source});`);
    await bind(...Object.values(helpers))();
    return { passed: true, actual: 'All behavioral checks passed.' };
  } finally {
    if (root) await act(async () => root.unmount());
  }
}

function createFrontendFixture(spec, variant) {
  if (!spec.fixture) return { width: 900, html: '<div id="root"></div>' };
  return new Function(`return (${spec.fixture});`)()(variant);
}

function response() {
  return {
    statusCode: 200,
    headersSent: false,
    body: undefined,
    ended: false,
    writes: 0,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(value) {
      this.body = value;
      this.writes++;
      return this;
    },
    end() {
      this.ended = true;
      this.writes++;
      return this;
    },
  };
}
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};
const deadline = (promise) =>
  Promise.race([
    promise,
    new Promise((_, reject) => {
      const timer = setTimeout(() => reject(new Error('Operation did not complete.')), 1500);
      timer.unref();
    }),
  ]);

async function fixtureDatabase() {
  const db = newDb();
  db.public.none(
    'CREATE TABLE products (id serial PRIMARY KEY, name text NOT NULL, price float NOT NULL, created_at timestamp NOT NULL DEFAULT now()); CREATE TABLE users (id serial PRIMARY KEY, email text UNIQUE NOT NULL, password_hash text NOT NULL);',
  );
  const { Pool } = db.adapters.createPg();
  const actualPool = new Pool();
  const products = [];
  for (let id = 1; id <= 45; id++) {
    const product = {
      id,
      name: id === 7 ? 'Tea' : 'Product ' + String(46 - id).padStart(2, '0'),
      price: id === 7 ? 4.5 : id / 2,
    };
    products.push(product);
    await actualPool.query('INSERT INTO products (name, price, created_at) VALUES ($1,$2,$3)', [
      product.name,
      product.price,
      new Date(Date.UTC(2026, 0, id)),
    ]);
  }
  const queries = [];
  const pool = {
    query: async (sql, params) => {
      queries.push({ sql, params });
      return actualPool.query(sql, params);
    },
  };
  return { pool, actualPool, products, queries };
}

const helpers = { assert, express, request, response, deferred, deadline };
const specFunction = (source) =>
  new Function(...Object.keys(helpers), `return (${source});`)(...Object.values(helpers));

async function gradeBackendCase(spec, test, load) {
  const calls = [];
  const context = {
    variant: test.variant,
    fixtures: {},
    calls,
    res: response(),
    next: (error) => calls.push(error ?? 'next'),
  };
  if (spec.database) {
    context.database = await fixtureDatabase();
    context.fixtures.pool = context.database.pool;
  }
  if (spec.fixtures) specFunction(spec.fixtures)(context);
  globalThis.__fixtures = context.fixtures;
  try {
    const candidate = await load();
    assert.equal(typeof candidate, 'function', 'The requested function must exist.');
    if (!spec.check) throw new Error('No backend behavioral check exists.');
    await specFunction(spec.check)({ ...context, candidate });
    return { passed: true, actual: 'All behavioral checks passed.' };
  } finally {
    await context.database?.actualPool.end();
  }
}

let result;
try {
  result = await gradeSubmission(await json(process.stdin));
} catch (error) {
  result = { cases: [], stdout: '', durationMs: 0, error: errorText(error) };
}
process.stdout.write(JSON.stringify(result));
process.exit(0);
