/** What an owner may set as an address. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { CannotStart, readConfig } from './config.ts';

const read = (more: Record<string, string>) => readConfig({ DEFT_URL: 'https://team.example', ...more });
const no = (more: Record<string, string>) => { try { read(more); } catch (error) { expect(error).toBeInstanceOf(CannotStart); return (error as Error).message; } throw new Error(`it was taken: ${JSON.stringify(more)}`); };

describe('addresses', () => {
  test('what is missing or wrong says what to write', () => {
    expect(no({ DEFT_URL: '' })).toBe('DEFT_URL is not set. Give it an address, for example https://team.example');
    expect(no({ DEFT_URL: 'team.example' })).toBe('DEFT_URL is not an address: use one like https://team.example');
    expect(no({ DEFT_URL: 'http://team.example' })).toBe('DEFT_URL must begin with https:// (http:// works for this machine only).');
    expect(no({ DEFT_EMAIL_URL: 'https://email.team.example/mail' })).toBe('DEFT_EMAIL_URL must be only the address, without a path: https://email.team.example');
  });
  test('an address on the internet has https without exception, and so has every one that people open', () => {
    for (const DEFT_API_URL of [undefined, '']) expect(read(DEFT_API_URL === undefined ? {} : { DEFT_API_URL }).deft).toEqual({ url: 'https://team.example', api: 'https://team.example' });
    expect(read({ DEFT_API_URL: 'https://team.example' }).deft).toEqual({ url: 'https://team.example', api: 'https://team.example', named: true });
    for (const http of ['http://api.team.example', 'http://deft.', 'http://deft.local:3001', 'http://10.0.0.5:3001', 'http://172.18.0.2:3001', 'http://3232235777', 'http://0xC0A80101', 'http://[fd00::1]:3001', 'ftp://deft', 'http://user@deft:3001', 'http://deft:3001/api']) expect(no({ DEFT_EMAIL_IN_DOCKER: 'yes', DEFT_API_URL: http }), http).toMatch(/must begin with https|must be only the address/);
    for (const name of ['DEFT_URL', 'DEFT_EMAIL_URL']) expect(no({ DEFT_EMAIL_IN_DOCKER: 'yes', [name]: 'http://deft:3001' })).toContain('must begin with https://');
  });
  test('the API of a Deft beside this server may have the name of a service in a network of Docker', () => {
    for (const http of ['http://deft:3001', 'http://deft', 'http://my-deft_1:3001', 'http://localhost:3001', 'http://127.0.0.1:3001', 'https://api.team.example']) expect(read({ DEFT_EMAIL_IN_DOCKER: 'yes', DEFT_API_URL: `${http}/` }).deft.api).toBe(http);
  });
  test('and nowhere but in our own image: in an office such a name can be another machine', () => {
    expect(no({ DEFT_API_URL: 'http://nas:3001' })).toBe('DEFT_API_URL must begin with https:// (http:// works for this machine only).');
    expect(readFileSync(join(import.meta.dirname, '../Dockerfile'), 'utf8')).toMatch(/^ENV .*\bDEFT_EMAIL_IN_DOCKER=yes\b/m);
  });
  test('a setting that is there and empty is not set', () => {
    expect(read({ DEFT_API_URL: '', DEFT_EMAIL_WORKSPACE: '', DEFT_EMAIL_URL: '', DEFT_EMAIL_PORT: '', DEFT_EMAIL_HOST: '', DEFT_EMAIL_GOOGLE_ID: '', DEFT_EMAIL_GOOGLE_SECRET: '', DEFT_EMAIL_PRIVATE_HOSTS: '' }))
      .toMatchObject({ url: 'http://127.0.0.1:8790', deft: { api: 'https://team.example' }, workspace: null, port: 8790, host: '127.0.0.1', google: null, net: { allowPrivate: [] }, gmailApiAgents: true });
  });
  test('DEFT_EMAIL_GMAIL_API_AGENTS defaults on, accepts on/off aliases, and rejects other values', () => {
    expect(read({}).gmailApiAgents).toBe(true);
    for (const on of ['', 'on', 'ON', 'true', '1']) expect(read({ DEFT_EMAIL_GMAIL_API_AGENTS: on }).gmailApiAgents, on).toBe(true);
    for (const off of ['off', 'OFF', 'false', '0']) expect(read({ DEFT_EMAIL_GMAIL_API_AGENTS: off }).gmailApiAgents, off).toBe(false);
    expect(no({ DEFT_EMAIL_GMAIL_API_AGENTS: 'maybe' })).toBe('DEFT_EMAIL_GMAIL_API_AGENTS must be on or off.');
  });
});
