import assert from 'node:assert/strict';
import test from 'node:test';

import { initialIdentity, selectIdentity } from '../src/core/identity-state';
import { homeRouteForRole, isActiveRole, navigationFor, routeRedirectForRole } from '../src/core/navigation';
import { findUser } from '../src/core/users';

test('switching between users derives the correct menu without retaining the previous role', () => {
  let state = initialIdentity;
  for (const [userId, role, expected] of [
    ['praktikan-01', 'praktikan', 'Riwayat'],
    ['asisten-01', 'asisten', 'Rekap'],
    ['asisten-02', 'asisten', 'Rekap'],
    ['praktikan-02', 'praktikan', 'Riwayat'],
  ] as const) {
    state = selectIdentity(state, userId, role);
    const currentUser = findUser(state.currentUserId);
    assert.ok(currentUser);
    assert.equal(currentUser.role, state.currentRole);
    const menu = navigationFor(currentUser.role);
    assert.equal(menu.catatan.label, expected);
    assert.equal(menu.jadwal.label, role === 'praktikan' ? 'Jadwal' : 'Sesi Saya');
    assert.equal(menu.profil.label, 'Profil');
  }
});

test('SRS-01 route access guards isolate unauthenticated, restricted, Praktikan, Asprak, and Aslab scopes', () => {
  assert.equal(isActiveRole('praktikan'), true);
  assert.equal(isActiveRole('asisten'), true);
  assert.equal(isActiveRole('admin'), true);
  assert.equal(isActiveRole('calon_asprak'), false);
  assert.equal(isActiveRole('asprak_ditolak'), false);
  assert.equal(isActiveRole('asprak_dicabut'), false);
  assert.equal(isActiveRole(undefined), false);

  assert.equal(homeRouteForRole('admin'), '/kelola-pengguna');
  assert.equal(homeRouteForRole('asisten'), '/jadwal');
  assert.equal(homeRouteForRole('praktikan'), '/jadwal');
  assert.equal(homeRouteForRole('asprak_dicabut'), '/');
  assert.equal(homeRouteForRole(null), '/');

  for (const blockedRole of [undefined, null, 'calon_asprak', 'asprak_ditolak', 'asprak_dicabut'] as const) {
    for (const access of ['practitioner', 'assistant', 'aslab', 'staff', 'participant-or-assistant', 'practitioner-or-aslab', 'active'] as const) {
      assert.equal(routeRedirectForRole(blockedRole, access), '/');
    }
  }

  assert.equal(routeRedirectForRole('praktikan', 'practitioner'), null);
  assert.equal(routeRedirectForRole('praktikan', 'participant-or-assistant'), null);
  assert.equal(routeRedirectForRole('praktikan', 'assistant'), '/jadwal');
  assert.equal(routeRedirectForRole('praktikan', 'aslab'), '/jadwal');
  assert.equal(routeRedirectForRole('praktikan', 'staff'), '/jadwal');

  assert.equal(routeRedirectForRole('asisten', 'assistant'), null);
  assert.equal(routeRedirectForRole('asisten', 'staff'), null);
  assert.equal(routeRedirectForRole('asisten', 'participant-or-assistant'), null);
  assert.equal(routeRedirectForRole('asisten', 'practitioner'), '/jadwal');
  assert.equal(routeRedirectForRole('asisten', 'aslab'), '/jadwal');

  assert.equal(routeRedirectForRole('admin', 'aslab'), null);
  assert.equal(routeRedirectForRole('admin', 'staff'), null);
  assert.equal(routeRedirectForRole('admin', 'assistant'), '/lokasi');
  assert.equal(routeRedirectForRole('admin', 'practitioner'), '/kelola-pengguna');
  assert.equal(routeRedirectForRole('admin', 'participant-or-assistant'), '/kelola-pengguna');
});

test('SRS-19 bill routes: list is Praktikan-only, detail allows Praktikan owner or Aslab, Asprak is redirected', () => {
  assert.equal(routeRedirectForRole('praktikan', 'practitioner-or-aslab'), null);
  assert.equal(routeRedirectForRole('admin', 'practitioner-or-aslab'), null);
  assert.equal(routeRedirectForRole('asisten', 'practitioner-or-aslab'), '/jadwal');
  assert.equal(routeRedirectForRole('asprak_dicabut', 'practitioner-or-aslab'), '/');
});
