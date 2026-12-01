import React, { useState } from 'react';
import { Shield, X } from 'lucide-react';
import { api } from '../api/client';
import type { AuthBootstrapStatus, AuthUser } from '../types/resqmind';

interface AuthModalProps {
  open: boolean;
  onClose: () => void;
  status: AuthBootstrapStatus;
  currentUser: AuthUser | null;
  onAuthenticated: (user: AuthUser, token: string) => void;
  onSignOut: () => void;
}

export const AuthModal: React.FC<AuthModalProps> = ({
  open,
  onClose,
  status,
  currentUser,
  onAuthenticated,
  onSignOut,
}) => {
  const needsSetup = !status.hasCoordinator && !status.envPasscodeActive;
  const [mode, setMode] = useState<'login' | 'bootstrap' | 'create_user'>(
    needsSetup ? 'bootstrap' : 'login',
  );
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [newRole, setNewRole] = useState<'analyst' | 'viewer'>('analyst');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (!open) return null;

  const handleBootstrap = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await api.bootstrapCoordinator({ name, email, password });
      api.setToken(res.token);
      onAuthenticated(res.user, res.token);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to claim coordinator access.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await api.login({ email: email || 'coordinator@resqmind.local', password });
      api.setToken(res.token);
      onAuthenticated(res.user, res.token);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setSubmitting(true);
    try {
      const created = await api.createUser({ name, email, password, role: newRole });
      setNotice(`Provisioned ${created.role} account for ${created.email}.`);
      setName('');
      setEmail('');
      setPassword('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create operator account.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between border-b border-slate-100 pb-4">
          <div className="flex items-center gap-2.5">
            <Shield className="h-5 w-5 text-orange-600" />
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                {currentUser ? 'Operator Session & Access' : needsSetup ? 'First-Run Coordinator Setup' : 'Operator Sign In'}
              </h2>
              <p className="text-xs text-slate-500">
                Role-based protection for uploads, AI agents, and dispatch approvals
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {currentUser ? (
          <div className="mt-4 space-y-4">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-sm">
              <div className="font-medium text-slate-900">{currentUser.name}</div>
              <div className="mt-0.5 text-xs text-slate-500">
                {currentUser.email} · Role: <span className="font-semibold text-slate-800">{currentUser.role}</span>
              </div>
            </div>

            {currentUser.role === 'coordinator' && (
              <div className="border-t border-slate-100 pt-4">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700">Provision Team Operator</span>
                  {mode !== 'create_user' && (
                    <button
                      type="button"
                      onClick={() => setMode('create_user')}
                      className="text-xs font-medium text-orange-600 hover:underline"
                    >
                      Add Analyst / Viewer
                    </button>
                  )}
                </div>
                {mode === 'create_user' && (
                  <form onSubmit={handleCreateUser} className="space-y-3">
                    <input
                      type="text"
                      required
                      placeholder="Full name"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
                    />
                    <input
                      type="email"
                      required
                      placeholder="operator@agency.org"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="password"
                        required
                        minLength={6}
                        placeholder="Password (min 6)"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
                      />
                      <select
                        value={newRole}
                        onChange={(e) => setNewRole(e.target.value as 'analyst' | 'viewer')}
                        className="rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
                      >
                        <option value="analyst">Analyst</option>
                        <option value="viewer">Viewer</option>
                      </select>
                    </div>
                    {notice && <p className="text-xs font-medium text-emerald-700">{notice}</p>}
                    {error && <p className="text-xs font-medium text-red-600">{error}</p>}
                    <button
                      type="submit"
                      disabled={submitting}
                      className="w-full rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                    >
                      {submitting ? 'Creating...' : 'Create Operator Account'}
                    </button>
                  </form>
                )}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  api.setToken(null);
                  onSignOut();
                  onClose();
                }}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Sign Out
              </button>
            </div>
          </div>
        ) : needsSetup ? (
          <form onSubmit={handleBootstrap} className="mt-4 space-y-3">
            <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              No coordinator account has been claimed yet. Set up the primary command coordinator credentials to unlock mission uploads, AI agent runs, and rescue approvals.
            </p>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Coordinator Name</label>
              <input
                type="text"
                required
                placeholder="Incident Commander"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Coordinator Email</label>
              <input
                type="email"
                required
                placeholder="coordinator@resqmind.org"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Password (min 6 characters)</label>
              <input
                type="password"
                required
                minLength={6}
                placeholder="Choose coordinator password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
              />
            </div>
            {error && <p className="text-xs font-medium text-red-600">{error}</p>}
            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-lg bg-orange-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-orange-700 disabled:opacity-50"
            >
              {submitting ? 'Claiming Coordinator Role...' : 'Claim Coordinator Access'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleLogin} className="mt-4 space-y-3">
            {status.envPasscodeActive && (
              <p className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-600">
                Server passcode authentication is active. Enter your email and coordinator passcode.
              </p>
            )}
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Operator Email</label>
              <input
                type="email"
                required={!status.envPasscodeActive}
                placeholder="coordinator@resqmind.org"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Password / Passcode</label>
              <input
                type="password"
                required
                placeholder="Enter password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
              />
            </div>
            {error && <p className="text-xs font-medium text-red-600">{error}</p>}
            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {submitting ? 'Signing In...' : 'Sign In'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
