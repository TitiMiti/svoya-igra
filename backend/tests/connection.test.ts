import assert from 'node:assert/strict';
import { test } from 'node:test';
import { roomLinks, shareOrigin } from '../src/shared/connection.js';

test('LAN share links use configured frontend origin even when the owner browses localhost; proxy origin stays exact', () => {
  const links = roomLinks(shareOrigin('http://192.168.1.9:5173')!, 'ABCDE');
  assert.equal(links.buzz, 'http://192.168.1.9:5173/buzz/ABCDE');
  assert.equal(links.board, 'http://192.168.1.9:5173/board/ABCDE');
  assert.equal(roomLinks('https://game.example', 'ABCDE').buzz, 'https://game.example/buzz/ABCDE');
  assert.equal(shareOrigin(undefined), null);
  assert.equal(shareOrigin('https://name:hostsecret@game.example'), null);
  assert.equal(shareOrigin('https://game.example?code=hostsecret'), null);
  assert.equal(shareOrigin('https://game.example/host/ABCDE'), null);
  assert.equal(shareOrigin('javascript:alert(1)'), null);
  assert.equal(shareOrigin('http://.example.com'), null);
  assert.equal(shareOrigin('http://0.0.0.0:3001'), null);
  assert.throws(() => roomLinks('http://home', '../secret'));
});