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

async function compile(code, spec) {
  const result = await build({
    stdin: {
      contents: `${code}\nexport { ${spec.entryPoint} as __candidate };`,
      sourcefile: 'candidate.js',
      loader: 'js',
      resolveDir: '/opt/runner',
    },
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    logLevel: 'silent',
    define: { 'process.env.NODE_ENV': '"development"' },
    plugins: [
      {
        name: 'scaffold-dependencies',
        setup(builder) {
          builder.onResolve({ filter: /.*/ }, (args) => {
            if (!args.importer.includes('candidate.')) return;
            if (Object.hasOwn(fixtureExports, args.path))
              return { path: args.path, namespace: 'fixture' };
            if (args.path === 'axios') return { path: 'axios', namespace: 'fixture' };
            if (args.path === 'express')
              return { path: require.resolve('express'), external: true };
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
    const tests = request.mode === 'example' ? spec.cases.slice(0, 1) : spec.cases;
    const compiled = await compile(request.code, spec);
    for (let index = 0; index < tests.length; index++) {
      const test = tests[index];
      const result = {
        name: test.name,
        input: bounded(test.input),
        expected: bounded(test.expected),
      };
      try {
        const path = `/work/candidate-${index}.mjs`;
        await writeFile(path, compiled, { flag: 'wx', mode: 0o600 });
        Object.assign(
          result,
          await gradeCase(
            spec,
            test,
            async () => (await import(pathToFileURL(path).href)).__candidate,
          ),
        );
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
  }
  return {
    cases: results,
    stdout: bounded(stdout, MAX_OUTPUT),
    durationMs: Math.round(performance.now() - started),
    ...(failure !== undefined && { error: failure }),
  };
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

const deferred = () => Promise.withResolvers();
const helpers = { assert, express, request, response, deferred, deadline };
const specFunction = (source) =>
  new Function(...Object.keys(helpers), `return (${source});`)(...Object.values(helpers));

async function gradeCase(spec, test, load) {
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
