// Verdict formatting and accepted-version history. Needs the built engine (RULES).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, writeFile, readdir, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { errorReport, refusalReport, okReport, lossLine, noteLines } from '../src/cli/report.mjs'
import { ensureIgnored, lastSnapshot, differsFromLastSnapshot, snapshot, GITIGNORE } from '../src/cli/history.mjs'
import { RULES } from '../skills/architecture-diagrams/assets/engine.mjs'

test('parse and refusal reports keep locations and truncation', () => {
  const errors = [
    { line: 2, character: 4, message: 'Unexpected token' },
    { line: 8, character: 0, message: 'Expected closing brace' },
  ]
  assert.equal(
    errorReport({ rel: '.diagram/S.c4', errors, maxErrors: 1, format: 1 }),
    [
      '[diagram] .diagram/S.c4 does not parse. Fix them now:',
      '  .diagram/S.c4:3:4  Unexpected token',
      '  (+1 more)',
      'Reminder: first line `// diagram v1`; tags go first inside braces; ids use letters/digits/_; no `specification` block needed.',
    ].join('\n'),
  )
  assert.equal(
    refusalReport({ rel: '.diagram/S.c4', problems: errors, rules: RULES, maxErrors: 1 }),
    [
      '[diagram] .diagram/S.c4 refused: hard for the user to read (not kept as a version). Fix it now:',
      '  .diagram/S.c4:3  Unexpected token',
      '  (+1 more)',
      'Rules: architecture only (no task/proof boxes), every element inside a schema group except person/external, ' +
        `titles ≤${RULES.title} chars, description ≤${RULES.description}, ` +
        `technology ≤${RULES.technology}, relation label ≤${RULES.relation}, detail in metadata.`,
    ].join('\n'),
  )
})

test('error and refusal reports switch their reminders and rules per format', () => {
  const error = { line: 6, character: 1, message: '"ghost" does not name any element' }
  assert.equal(
    errorReport({ rel: 'x.txt', errors: [error], format: 2 }),
    [
      '[diagram] x.txt does not parse. Fix them now:',
      '  x.txt:7:1  "ghost" does not name any element',
      'Reminder: first line `// diagram v2`; one element per line, children indented under their group; ' +
        'links `A -> B : label` use names written in the file.',
    ].join('\n'),
  )
  assert.match(errorReport({ rel: 'x.txt', errors: [error], format: 3 }), /Reminder: first line `\/\/ diagram v2`/)
  const problem = { line: 3, character: 1, message: 'too long' }
  assert.equal(
    refusalReport({ rel: 'x.txt', problems: [problem], rules: RULES, format: 2 }),
    [
      '[diagram] x.txt refused: hard for the user to read (not kept as a version). Fix it now:',
      '  x.txt:4  too long',
      `Rules: architecture only (no task/proof boxes), every element indented under a group except [person]/[external], ` +
        `titles ≤${RULES.title} chars, description ≤${RULES.description}, ` +
        `technology ≤${RULES.technology}, relation label ≤${RULES.relation}, detail in "key: value" lines.`,
    ].join('\n'),
  )
  assert.match(
    refusalReport({ rel: 'x.txt', problems: [problem], rules: RULES }),
    /inside a schema group except person\/external[\s\S]*detail in metadata\./,
  )
})

test('mass-deletion notes print v2 titles, v1 ids otherwise', () => {
  const diff = {
    beforeCount: 20,
    elements: { removed: Array.from({ length: 10 }, (_, i) => ({ id: `g.n${i}`, title: `Node ${i}` })) },
  }
  const v2note = /removed: Node 0, Node 1, Node 2, Node 3, Node 4, Node 5, Node 6, Node 7 \(\+2 more\)\./
  const v1note = /removed: g\.n0, g\.n1, g\.n2, g\.n3, g\.n4, g\.n5, g\.n6, g\.n7 \(\+2 more\)\./
  assert.match(lossLine(diff, { snapshot: 's.c4', format: 2 }), v2note)
  assert.match(lossLine(diff, { snapshot: 's.c4' }), v1note)
})

test('valid reports list schemas, drill-downs, flows and notes without carrying state', () => {
  const result = {
    views: [{ id: 'shop_view', nodes: [{}, {}] }],
    viewOfElement: { shop: 'shop_view', 'shop.api': 'api_view' },
    schemas: [{ element: 'shop', view: 'shop_view', title: 'Web shop' }],
    extras: [{ title: 'Checkout' }],
  }
  const icons = 'Icons: a neutral icon hint.'
  assert.equal(
    okReport({ result, version: 2, icons }),
    ['[diagram] Diagram v2 valid: Web shop (2 boxes), 1 drill-down view(s), flows: Checkout.', icons].join('\n'),
  )
  const text = '[diagram] Diagram valid: Web shop (2 boxes), 1 drill-down view(s), flows: Checkout.\n' + icons
  assert.equal(okReport({ result, icons }), text)
  assert.equal(okReport({ result, icons }), text, 'icon line repetition is up to the caller')
  assert.equal(okReport({ result: { views: [], schemas: [], extras: [] } }), '[diagram] Diagram valid: no schema.')
})

async function workspace(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'architecture-diagrams-shared-'))
  t.after(async () => {
    // Verify the resolved cleanup target is precisely this test's temporary workspace.
    assert.equal(path.dirname(path.resolve(dir)), path.resolve(tmpdir()))
    assert.match(path.basename(dir), /^architecture-diagrams-shared-/)
    await rm(dir, { recursive: true, force: true })
  })
  return dir
}

test('history uses explicit directories, unchanged names and source deduplication', async (t) => {
  const dir = path.join(await workspace(t), 'history')
  const source = '// diagram v1\nmodel {}\n'
  assert.deepEqual(await lastSnapshot(dir), { count: 0 })
  assert.equal(await differsFromLastSnapshot(dir, source), true)
  assert.equal(await snapshot(dir, source), 1)
  const first = await lastSnapshot(dir)
  assert.equal(first.count, 1)
  assert.equal(first.index, 1)
  assert.match(first.last, /^0001-\d{8}T\d{6}Z\.c4$/)
  assert.equal(await readFile(path.join(dir, first.last), 'utf8'), source)
  assert.equal(await differsFromLastSnapshot(dir, source), false)
  assert.equal(await snapshot(dir, source), 1)
  assert.equal((await readdir(dir)).length, 1)
  const changed = source + '// Updated\n'
  assert.equal(await differsFromLastSnapshot(dir, changed), true)
  assert.equal(await snapshot(dir, changed), 2)
  const second = await lastSnapshot(dir)
  assert.equal(second.count, 2)
  assert.equal(second.index, 2)
  assert.match(second.last, /^0002-\d{8}T\d{6}Z\.c4$/)
  assert.equal(await readFile(path.join(dir, second.last), 'utf8'), changed)
})

test('history mixes .c4 and .txt snapshots in one directory', async (t) => {
  const dir = path.join(await workspace(t), 'history')
  await mkdir(dir)
  await writeFile(path.join(dir, '0001-20260101T000000Z.c4'), 'a')
  await writeFile(path.join(dir, '0002-20260102T000000Z.txt'), 'b')
  await writeFile(path.join(dir, '0010-20260110T000000Z.c4'), 'c')
  assert.deepEqual(await lastSnapshot(dir), { count: 3, last: '0010-20260110T000000Z.c4', index: 10 })
  assert.equal(await snapshot(dir, 'c'), 10, 'an identical last snapshot of the other extension is not duplicated')
  assert.equal(await snapshot(dir, 'd', '.txt'), 11)
  const latest = await lastSnapshot(dir)
  assert.equal(latest.count, 4)
  assert.match(latest.last, /^0011-\d{8}T\d{6}Z\.txt$/)
  assert.equal(await snapshot(dir, 'd'), 11, 'the .txt last snapshot deduplicates by content')
  assert.equal((await readdir(dir)).length, 4)
})

test('ignore creation preserves existing files', async (t) => {
  const dir = await workspace(t)
  const created = path.join(dir, '.diagram')
  await ensureIgnored(created)
  assert.equal(await readFile(path.join(created, '.gitignore'), 'utf8'), GITIGNORE)
  assert.equal(GITIGNORE, '# Created by architecture-diagrams: diagrams can name internal hosts and stay out of git.\n*\n')
  await ensureIgnored(created)
  assert.equal(await readFile(path.join(created, '.gitignore'), 'utf8'), GITIGNORE)
  const existing = path.join(dir, 'existing')
  await mkdir(existing)
  await writeFile(path.join(existing, '.gitignore'), '# Keep these rules\n*.c4\n')
  await ensureIgnored(existing)
  assert.equal(await readFile(path.join(existing, '.gitignore'), 'utf8'), '# Keep these rules\n*.c4\n')
})

test('snapshot indices remain monotonic beyond four digits', async (t) => {
  const dir = path.join(await workspace(t), 'history')
  await mkdir(dir)
  await writeFile(path.join(dir, '9999-x.c4'), 'older')
  await writeFile(path.join(dir, '10000-y.c4'), 'newest')
  assert.deepEqual(await lastSnapshot(dir), { count: 2, last: '10000-y.c4', index: 10000 })
  assert.equal(await differsFromLastSnapshot(dir, 'newest'), false)
  assert.equal(await snapshot(dir, 'newest'), 10000)
  assert.equal(await snapshot(dir, 'next'), 10001)
  assert.equal((await lastSnapshot(dir)).index, 10001)
})

test('v2 notes are reported apart from the readability advice', () => {
  assert.equal(noteLines({ rel: 'x.txt', notes: [] }), '')
  const text = noteLines({ rel: 'x.txt', notes: [{ message: '"API" read as "Shop/API gateway"', line: 9, character: 1 }] })
  assert.equal(text, 'Notes (accepted): check them; write a guessed name as it is in the file.\n  x.txt:10  "API" read as "Shop/API gateway"')
})
