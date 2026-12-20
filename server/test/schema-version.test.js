// ── Чем помечается обновлённая схема магазина (1.8.47) ──
//
// Схема у каждого магазина своя. Фоновая обновлялка (admin/schema-updater.service.ts)
// сравнивает метку набора миграций с той, что запомнена у магазина: совпали — обновлять
// нечего. Пока меткой было ИМЯ последней миграции, этого хватало ровно до того дня, когда
// новая миграция получила имя, по алфавиту стоящее раньше уже применённой последней:
// метка не изменилась, и ни один работающий магазин новых колонок не получил бы, а
// программа полезла бы за ними посреди работы.
//
// Теперь в метку входит и КОЛИЧЕСТВО миграций — оно меняется от любой новой, как бы её
// ни назвали. Этот тест держит оба свойства.
//
// Запуск: npm test (в папке server)
require('reflect-metadata')
const test = require('node:test')
const assert = require('node:assert/strict')
const { readdirSync, existsSync } = require('node:fs')
const { join } = require('node:path')

const { TenantSchemaService } = require('../dist/admin/tenant-schema.service')

const DIR = join(process.cwd(), 'prisma', 'migrations')
const papki = () =>
  readdirSync(DIR, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort()

test('метка набора миграций — имя последней и их количество', () => {
  const metka = new TenantSchemaService(null).latestMigration()
  const names = papki()
  assert.equal(metka, `${names[names.length - 1]}\u00b7${names.length}`)
  // Количество — именно то, что делает метку чувствительной к новой миграции
  // с «ранним» именем: оно растёт всегда
  assert.match(metka, /\u00b7\d+$/)
})

test('миграции этого выпуска на месте, и последняя по имени — страховочная', () => {
  const names = papki()
  for (const n of ['20261220_izgotovitel_vypuska', '20261220_oklad_za_proizvodstvo', '20261220_zarplata_i_izgotovitel']) {
    assert.ok(names.includes(n), `нет миграции ${n}`)
    assert.ok(existsSync(join(DIR, n, 'migration.sql')), `в ${n} нет migration.sql`)
  }
  // Страховочная обязана стоять последней: её задача — сдвинуть метку набора
  assert.equal(names[names.length - 1], '20261220_zarplata_i_izgotovitel')
})

test('страховочная миграция идемпотентна — её можно применить к любой схеме', () => {
  const sql = require('node:fs').readFileSync(join(DIR, '20261220_zarplata_i_izgotovitel', 'migration.sql'), 'utf8')
  const stroki = sql.split('\n').filter((s) => /^\s*ALTER\b/i.test(s))
  assert.equal(stroki.length, 2, 'ожидались две колонки')
  for (const s of stroki) assert.match(s, /ADD COLUMN IF NOT EXISTS/i, 'без IF NOT EXISTS повтор уронил бы запуск сервера')
  assert.match(sql, /"salaryProd"/)
  assert.match(sql, /"madeName"/)
})
