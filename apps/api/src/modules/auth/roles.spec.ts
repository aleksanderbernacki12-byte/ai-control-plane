import { isRole, parseRole, roleAtLeast } from './roles.js';

describe('roles', () => {
  it('orders viewer < developer < admin < owner', () => {
    expect(roleAtLeast('owner', 'admin')).toBe(true);
    expect(roleAtLeast('admin', 'admin')).toBe(true);
    expect(roleAtLeast('developer', 'admin')).toBe(false);
    expect(roleAtLeast('viewer', 'developer')).toBe(false);
  });

  it('recognises only the four roles', () => {
    expect(isRole('admin')).toBe(true);
    expect(isRole('root')).toBe(false);
    expect(() => parseRole('root')).toThrow(/root/);
    expect(parseRole('viewer')).toBe('viewer');
  });
});
