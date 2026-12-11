import { describe, expect, it } from 'vitest';
import { ALL_PROJECTS, NO_PROJECT, deviceInProject, inProject } from './projects';
import { normalize, renamedProject } from './store';
import type { Account, Device } from './types';

const device = (id: string, project: string): Device => ({ id, name: id, kind: 'laptop', os: '', project, status: 'idle', statusAt: null, note: '', createdAt: '' });
const account = (project: string, deviceIds: string[]) => ({ projects: project ? project.split('+') : [], deviceIds }) as unknown as Account;

describe('project filter', () => {
  const devices = new Map([
    ['d1', device('d1', 'گومان')],
    ['d2', device('d2', '')],
  ]);

  it('matches an account by its own project or a device’s project', () => {
    expect(inProject(account('میرزا', ['d2']), 'میرزا', devices)).toBe(true);
    expect(inProject(account('', ['d1']), 'گومان', devices)).toBe(true);
    expect(inProject(account('میرزا', ['d2']), 'گومان', devices)).toBe(false);
    expect(inProject(account('', ['d2']), NO_PROJECT, devices)).toBe(true);
    expect(inProject(account('', ['d1']), NO_PROJECT, devices)).toBe(false);
    expect(inProject(account('x', []), ALL_PROJECTS, devices)).toBe(true);
    expect(inProject(account('میرزا+گومان', []), 'گومان', devices)).toBe(true);
    expect(inProject(account('میرزا+گومان', []), 'میرزا', devices)).toBe(true);
  });

  it('matches a device by its own project or an account logged in on it', () => {
    const accounts = [account('میرزا', ['d2'])];
    expect(deviceInProject(devices.get('d2')!, 'میرزا', accounts)).toBe(true);
    expect(deviceInProject(devices.get('d1')!, 'میرزا', accounts)).toBe(false);
    expect(deviceInProject(devices.get('d1')!, 'گومان', accounts)).toBe(true);
  });
});

describe('renaming and removing projects', () => {
  const db = normalize({
    accounts: [
      { id: 'a', project: 'میرزا' },
      { id: 'b', projects: ['میرزا', 'گومان'] },
      { id: 'c', projects: [] },
    ],
    devices: [{ id: 'd', project: 'میرزا' }],
  });

  it('moves the old single project into the list', () => {
    expect(db.accounts.map((a) => a.projects)).toEqual([['میرزا'], ['میرزا', 'گومان'], []]);
    expect('project' in db.accounts[0]).toBe(false);
  });

  it('renames everywhere and merges into an existing name', () => {
    const next = renamedProject(db, 'میرزا', 'گومان');
    expect(next.accounts.map((a) => a.projects)).toEqual([['گومان'], ['گومان'], []]);
    expect(next.devices[0].project).toBe('گومان');
  });

  it('removes a project from every account and device', () => {
    const next = renamedProject(db, 'میرزا', '');
    expect(next.accounts.map((a) => a.projects)).toEqual([[], ['گومان'], []]);
    expect(next.devices[0].project).toBe('');
  });
});
