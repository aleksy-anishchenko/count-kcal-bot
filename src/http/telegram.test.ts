import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { test } from 'node:test';
import { verifyTelegramInitData } from './telegram.ts';

const token = '123456:fake-token';
const authDate = 1_770_000_000;
const now = authDate * 1000;
const user = '{"id":1234567890123,"first_name":"Анна + Иван"}';

// Фиксированный пример независимо посчитан через Python hmac, включая signature.
const hash = '03865bfcac75b91779a9024be9732f84489c59b30d9194cdd45e8f1b45d2898e';
const sample = new URLSearchParams({
  user, start_param: 'invite_42', hash, signature: 'example', query_id: 'test+=&%', auth_date: String(authDate),
}).toString();

function signed(fields: Record<string, string>) {
  const key = createHmac('sha256', 'WebAppData').update(token).digest();
  const data = Object.keys(fields).sort().map(k => k + '=' + fields[k]).join('\n');
  const digest = createHmac('sha256', key).update(data).digest('hex');
  return new URLSearchParams({ ...fields, hash: digest }).toString();
}

test('вход по приглашению проверяет все поля и возвращает только подписанные данные', () => {
  assert.deepEqual(verifyTelegramInitData(sample, token, now), {
    id: 1234567890123, startParam: 'invite_42', authDate, hash,
  });
  const direct = signed({ auth_date: String(authDate), user });
  assert.deepEqual(verifyTelegramInitData(direct, token, now), {
    id: 1234567890123, authDate, hash: new URLSearchParams(direct).get('hash'),
  });
});

test('отклоняет чужой токен, подмену полей, добавленные и продублированные параметры', () => {
  assert.equal(verifyTelegramInitData(sample, 'other:fake', now), null);
  for (const raw of [
    '', sample.replace('1234567890123', '92'), sample.replace('invite_42', 'other'),
    sample.replace('signature=example&', ''), sample.replace(hash, '0'.repeat(64)),
    sample.replace(hash, 'g'.repeat(64)), sample.replace(hash, '123'), sample + '&unexpected=value',
    sample + '&hash=' + hash, sample + '&%75ser=' + encodeURIComponent(user), sample + '&start_param=invite_42',
  ]) assert.equal(verifyTelegramInitData(raw, token, now), null);
});

test('принимает только свежий вход с допуском на небольшую разницу часов', () => {
  for (const offset of [-30, 0, 300]) assert.ok(verifyTelegramInitData(sample, token, now + offset * 1000));
  for (const offset of [-31, 301]) assert.equal(verifyTelegramInitData(sample, token, now + offset * 1000), null);
  for (const date of ['', '1.77e9', '1770000000.1', String(now)]) {
    assert.equal(verifyTelegramInitData(signed({ auth_date: date, user }), token, now), null);
  }
  assert.equal(verifyTelegramInitData(signed({ user }), token, now), null);
});

test('даже с верной подписью нужен корректный ID человека', () => {
  const auth_date = String(authDate);
  assert.equal(verifyTelegramInitData(signed({ auth_date }), token, now), null);
  for (const invalid of [
    '{', 'null', '[]', '{}', '{"id":"1"}', '{"id":0}', '{"id":-1}', '{"id":3.5}',
    '{"id":9007199254740992}', '{"id":1,"is_bot":true}',
  ]) assert.equal(verifyTelegramInitData(signed({ auth_date, user: invalid }), token, now), null);
});

test('ограничивает размер входных данных и отклоняет неоднозначные поля', () => {
  function check(extra: string) {
    return verifyTelegramInitData(signed({ auth_date: String(authDate), user, query_id: extra }), token, now);
  }
  assert.equal(check('x'.repeat(16 * 1024)), null);
  assert.equal(check('query\nstart_param=second'), null);
});
