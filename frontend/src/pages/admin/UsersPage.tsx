import { useState } from 'react';
import { api, ApiError } from '../../api/client';
import type { AdminUser, Plan, Role, User } from '../../api/types';
import { useApi } from '../../hooks/useApi';
import { useDebounced } from '../../hooks/useDebounced';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { ErrorState, Loading } from '../../components/States';
import { PageHead, formatDate, initialsOf } from '../../components/Bits';
import { Icon } from '../../components/Icon';

export function UsersPage() {
  const { user: me } = useAuth();
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [role, setRole] = useState('');
  const q = useDebounced(search);
  const { data, error, loading, reload } = useApi(() => api<AdminUser[]>('/admin/users', { query: { search: q, role } }), [q, role]);

  const plans = useApi(() => api<Plan[]>('/admin/plans'));

  const update = async (u: User, body: Partial<Pick<User, 'role' | 'isActive' | 'planId'>>) => {
    try {
      await api(`/admin/users/${u.id}`, { method: 'PATCH', body });
      toast('success', `${u.name} updated.`);
      reload(true);
    } catch (e) {
      toast('error', e instanceof ApiError ? e.message : 'Could not update.');
    }
  };

  return (
    <>
      <PageHead title="Users" sub="Everyone with an account, their plan and how much they make. Changing a role or blocking someone signs them out." />
      <div className="toolbar" role="search">
        <div className="search">
          <Icon name="search" size={16} />
          <label className="sr-only" htmlFor="u-search">
            Search users
          </label>
          <input id="u-search" className="input" type="search" placeholder="Search name or email" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <label className="sr-only" htmlFor="u-role">
          Role
        </label>
        <select id="u-role" className={`select chip ${role ? 'is-set' : ''}`} value={role} onChange={(e) => setRole(e.target.value)}>
          <option value="">All roles</option>
          <option value="ADMIN">Admins</option>
          <option value="CREATOR">Creators</option>
        </select>
      </div>
      {error && <ErrorState error={error} onRetry={() => reload()} />}
      {loading && !data ? (
        <Loading />
      ) : (
        data && (
          <div className="table-wrap">
            <table className="cards t-users">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Plan</th>
                  <th>Videos</th>
                  <th>Role</th>
                  <th>Active</th>
                  <th>Joined</th>
                </tr>
              </thead>
              <tbody>
                {data.map((u) => (
                  <tr key={u.id} className="spot lit">
                    <td>
                      <div className="person">
                        <span className="avatar sm" aria-hidden="true">
                          {initialsOf(u.name)}
                        </span>
                        <div>
                          <div className="cell-main">
                            {u.name} {u.id === me?.id && <span className="dim">(you)</span>}
                          </div>
                          <div className="cell-sub">{u.email}</div>
                        </div>
                      </div>
                    </td>
                    <td>
                      {u.role === 'ADMIN' ? (
                        <span className="cell-sub">Owner</span>
                      ) : (
                        <select className="select" aria-label={`Plan for ${u.name}`} value={u.planId ?? ''} onChange={(e) => update(u, { planId: e.target.value })}>
                          {!u.planId && <option value="">No plan</option>}
                          {(plans.data ?? [])
                            .filter((p) => p.isActive || p.id === u.planId)
                            .map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name}
                              </option>
                            ))}
                        </select>
                      )}
                    </td>
                    <td className="cell-sub">
                      {u.role === 'ADMIN' && u.videosTotal === 0 ? '' : `${u.videosThisMonth} this month · ${u.videosTotal} in all`}
                    </td>
                    <td>
                      <label className="sr-only" htmlFor={`r-${u.id}`}>
                        Role for {u.name}
                      </label>
                      <select id={`r-${u.id}`} className="select" value={u.role} disabled={u.id === me?.id} title={u.id === me?.id ? "You can't change your own role." : undefined} onChange={(e) => update(u, { role: e.target.value as Role })}>
                        <option value="CREATOR">Creator</option>
                        <option value="ADMIN">Admin</option>
                      </select>
                    </td>
                    <td>
                      <label className="toggle" title={u.id === me?.id ? "You can't turn off your own account." : undefined}>
                        <input type="checkbox" checked={u.isActive} disabled={u.id === me?.id} onChange={() => update(u, { isActive: !u.isActive })} aria-label={`${u.name} can sign in`} />
                        {u.isActive ? 'Can sign in' : 'Blocked'}
                      </label>
                    </td>
                    <td className="cell-sub">{formatDate(u.createdAt, false)}</td>
                  </tr>
                ))}
                {data.length === 0 && (
                  <tr>
                    <td colSpan={6} className="muted">
                      No users match.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )
      )}
    </>
  );
}
