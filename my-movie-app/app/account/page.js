'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import { useAuth, sessionExpiresAt } from '../context/AuthContext';

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
const USERNAME_RE = /^[A-Za-z0-9_.]{3,16}$/;
const PASSWORD_CHARS_RE = /^[A-Za-z\d!@#$%^&*()_+\-=]*$/;

const TABS = [
  { id: 'profile', label: 'Profile' },
  { id: 'security', label: 'Security' },
  { id: 'danger', label: 'Danger zone' },
];

const card = 'p-6 bg-slate-900/50 rounded-xl border border-white/5';
const inputCls =
  'w-full p-3 bg-slate-800/70 rounded-md border border-gray-700 text-white focus:ring-2 focus:ring-purple-500 focus:outline-none';
const primaryBtn =
  'px-5 py-2.5 font-semibold text-white bg-purple-600 rounded-md hover:bg-purple-700 transition-colors disabled:opacity-40 disabled:cursor-not-allowed';

function passwordChecks(pw) {
  return [
    { label: '8–64 characters', ok: pw.length >= 8 && pw.length <= 64 },
    { label: 'At least one letter', ok: /[A-Za-z]/.test(pw) },
    { label: 'At least one number', ok: /\d/.test(pw) },
    { label: 'Only letters, numbers and !@#$%^&*()_+-=', ok: pw.length > 0 && PASSWORD_CHARS_RE.test(pw) },
  ];
}

function passwordStrength(pw) {
  if (!pw) return { score: 0, label: '' };
  let score = 0;
  if (pw.length >= 8) score++;
  if (pw.length >= 12) score++;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score++;
  if (/\d/.test(pw)) score++;
  if (/[^A-Za-z\d]/.test(pw)) score++;
  const labels = ['Very weak', 'Weak', 'Fair', 'Good', 'Strong', 'Excellent'];
  return { score, label: labels[score] };
}

function Toast({ toast }) {
  return (
    <AnimatePresence>
      {toast && (
        <motion.div
          key={toast.id}
          initial={{ opacity: 0, y: -12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -12 }}
          role="status"
          className={`fixed top-6 left-1/2 -translate-x-1/2 z-50 px-5 py-3 rounded-lg shadow-lg text-sm font-medium border ${
            toast.type === 'error'
              ? 'bg-red-950/90 border-red-500/50 text-red-200'
              : 'bg-emerald-950/90 border-emerald-500/50 text-emerald-200'
          }`}
        >
          {toast.text}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function PasswordInput({ value, onChange, placeholder, autoComplete }) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <input
        type={show ? 'text' : 'password'}
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        autoComplete={autoComplete}
        maxLength={64}
        required
        className={`${inputCls} pr-16`}
      />
      <button
        type="button"
        onClick={() => setShow((s) => !s)}
        className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-gray-400 hover:text-white px-2 py-1"
        aria-label={show ? 'Hide password' : 'Show password'}
      >
        {show ? 'Hide' : 'Show'}
      </button>
    </div>
  );
}

function Avatar({ src, name, size = 'w-24 h-24' }) {
  const initials = (name || '?').slice(0, 2).toUpperCase();
  return (
    <div className={`${size} rounded-full overflow-hidden border-2 border-purple-500/50 bg-gradient-to-br from-purple-700 to-fuchsia-700 flex items-center justify-center shrink-0`}>
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="Profile picture" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
      ) : (
        <span className="text-2xl font-bold text-white">{initials}</span>
      )}
    </div>
  );
}

function useCountdown(target) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  if (!target) return null;
  const ms = Math.max(0, target - now);
  const m = Math.floor(ms / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  return `${m}m ${String(s).padStart(2, '0')}s`;
}

export default function AccountPage() {
  const { user, ready, logout, updateUser, authFetch } = useAuth();
  const router = useRouter();

  const [tab, setTab] = useState('profile');
  const [profile, setProfile] = useState(null);
  const [toast, setToast] = useState(null);
  const notify = useCallback((text, type = 'success') => {
    const id = Date.now();
    setToast({ id, text, type });
    setTimeout(() => setToast((t) => (t?.id === id ? null : t)), 4000);
  }, []);

  // Username
  const [newUsername, setNewUsername] = useState('');
  const [savingUsername, setSavingUsername] = useState(false);

  // Avatar
  const fileInput = useRef(null);
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState('');
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);

  // Password
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);

  // Delete
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [deleting, setDeleting] = useState(false);

  const expiresIn = useCountdown(sessionExpiresAt(user));

  useEffect(() => {
    if (ready && !user) router.push('/login');
  }, [ready, user, router]);

  // Load the latest profile from the server
  useEffect(() => {
    if (!user?.access_token) return;
    (async () => {
      const res = await authFetch('/account/me');
      if (res.ok) {
        const me = await res.json();
        setProfile(me);
        setNewUsername(me.username);
      } else {
        setNewUsername(user.username || '');
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.access_token]);

  useEffect(() => () => preview && URL.revokeObjectURL(preview), [preview]);

  const pickFile = (f) => {
    if (!f) return;
    if (!IMAGE_TYPES.includes(f.type)) return notify('Please choose a JPEG, PNG, GIF or WebP image.', 'error');
    if (f.size > MAX_IMAGE_BYTES) return notify('Image must be 5 MB or smaller.', 'error');
    setFile(f);
    setPreview(URL.createObjectURL(f));
  };

  const clearFile = () => {
    setFile(null);
    setPreview('');
    if (fileInput.current) fileInput.current.value = '';
  };

  const handleUpload = async () => {
    if (!file) return;
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await authFetch('/account/profile-pic/upload', { method: 'POST', body: formData });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || 'Upload failed');
      setProfile(data);
      updateUser({ profile_pic_url: data.profile_pic_url });
      clearFile();
      notify('Profile picture updated!');
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setUploading(false);
    }
  };

  const currentUsername = profile?.username || user?.username || '';
  const usernameValid = USERNAME_RE.test(newUsername);
  const usernameChanged = newUsername !== currentUsername;

  const handleUsernameUpdate = async (e) => {
    e.preventDefault();
    if (!usernameValid || !usernameChanged) return;
    setSavingUsername(true);
    try {
      const res = await authFetch('/account/username', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: user.user_id, new_username: newUsername }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'Failed to update username.');
      setProfile(data);
      updateUser({ username: data.username });
      notify('Username updated!');
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setSavingUsername(false);
    }
  };

  const checks = useMemo(() => passwordChecks(newPassword), [newPassword]);
  const strength = useMemo(() => passwordStrength(newPassword), [newPassword]);
  const passwordsMatch = newPassword.length > 0 && newPassword === confirmPassword;
  const canChangePassword = oldPassword && checks.every((c) => c.ok) && passwordsMatch && oldPassword !== newPassword;

  const handlePasswordUpdate = async (e) => {
    e.preventDefault();
    if (!canChangePassword) return;
    setSavingPassword(true);
    try {
      const res = await authFetch('/account/password', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: user.user_id, old_password: oldPassword, new_password: newPassword }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'Failed to update password.');
      setOldPassword('');
      setNewPassword('');
      setConfirmPassword('');
      notify('Password changed. Use your new password next time you log in.');
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setSavingPassword(false);
    }
  };

  const handleDelete = async (e) => {
    e.preventDefault();
    if (deleteConfirm !== 'DELETE' || !deletePassword) return;
    setDeleting(true);
    try {
      const res = await authFetch('/account', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: deletePassword }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'Could not delete account.');
      logout();
      router.push('/');
    } catch (err) {
      notify(err.message, 'error');
      setDeleting(false);
    }
  };

  const handleLogout = () => {
    logout();
    router.push('/login');
  };

  if (!user) return null;

  const fullName = [profile?.first_name, profile?.last_name].filter(Boolean).join(' ');

  return (
    <main className="min-h-screen shiny-gradient-bg p-4 md:p-8">
      <Toast toast={toast} />
      <div className="max-w-5xl mx-auto">
        <div className="flex flex-wrap justify-between items-center gap-4 mb-8">
          <div>
            <h1 className="text-3xl md:text-4xl font-orbitron font-bold text-white">Account</h1>
            <p className="text-sm text-gray-400 mt-1">Manage your profile, security and data.</p>
          </div>
          <Link href="/chat" className="text-sm text-purple-300 hover:text-white bg-white/10 px-4 py-2 rounded-md">
            ← Back to Chat
          </Link>
        </div>

        <div className="grid md:grid-cols-[280px_1fr] gap-6">
          {/* Overview card */}
          <aside className="bg-gradient-to-br from-slate-800/80 to-slate-900/60 backdrop-blur-lg p-6 rounded-2xl border border-purple-500/30 h-fit">
            <div className="flex flex-col items-center text-center">
              <Avatar src={preview || profile?.profile_pic_url || user.profile_pic_url} name={currentUsername} />
              <h2 className="mt-4 text-lg font-semibold text-white break-all">{fullName || currentUsername}</h2>
              <p className="text-sm text-gray-400">@{currentUsername}</p>
              {profile?.is_verified && (
                <span className="mt-2 text-[11px] px-2 py-0.5 rounded-full bg-emerald-600/20 border border-emerald-500/40 text-emerald-200">
                  ✓ Verified email
                </span>
              )}
            </div>
            <dl className="mt-6 space-y-3 text-sm">
              <div>
                <dt className="text-gray-500 text-xs uppercase tracking-wide">Email</dt>
                <dd className="text-gray-200 break-all">{profile?.email || user.email}</dd>
              </div>
              {profile?.mobile_no && (
                <div>
                  <dt className="text-gray-500 text-xs uppercase tracking-wide">Mobile</dt>
                  <dd className="text-gray-200">{profile.mobile_no.replace(/.(?=.{4})/g, '•')}</dd>
                </div>
              )}
              <div>
                <dt className="text-gray-500 text-xs uppercase tracking-wide">Session expires in</dt>
                <dd className="text-gray-200 font-mono">{expiresIn || '—'}</dd>
              </div>
            </dl>
            <button onClick={handleLogout} className="mt-6 w-full py-2 text-sm text-gray-200 bg-white/10 rounded-md hover:bg-white/20">
              Log out
            </button>
          </aside>

          {/* Settings */}
          <section className="bg-gradient-to-br from-slate-800/80 to-slate-900/60 backdrop-blur-lg p-6 rounded-2xl border border-purple-500/30">
            <div role="tablist" className="flex gap-1 p-1 bg-black/30 rounded-lg mb-6 w-fit">
              {TABS.map((t) => (
                <button
                  key={t.id}
                  role="tab"
                  aria-selected={tab === t.id}
                  onClick={() => setTab(t.id)}
                  className={`px-4 py-2 text-sm rounded-md transition-colors ${
                    tab === t.id
                      ? t.id === 'danger'
                        ? 'bg-red-600/80 text-white'
                        : 'bg-purple-600 text-white'
                      : 'text-gray-300 hover:text-white hover:bg-white/10'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <AnimatePresence mode="wait">
              <motion.div
                key={tab}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.15 }}
                className="space-y-6"
              >
                {tab === 'profile' && (
                  <>
                    <div className={card}>
                      <h3 className="text-xl font-bold text-white mb-1">Profile picture</h3>
                      <p className="text-xs text-gray-400 mb-4">JPEG, PNG, GIF or WebP, up to 5 MB.</p>
                      <div
                        onDragOver={(e) => {
                          e.preventDefault();
                          setDragging(true);
                        }}
                        onDragLeave={() => setDragging(false)}
                        onDrop={(e) => {
                          e.preventDefault();
                          setDragging(false);
                          pickFile(e.dataTransfer.files?.[0]);
                        }}
                        onClick={() => fileInput.current?.click()}
                        className={`cursor-pointer rounded-lg border-2 border-dashed p-6 flex items-center gap-4 transition-colors ${
                          dragging ? 'border-purple-400 bg-purple-500/10' : 'border-gray-700 hover:border-purple-500/60'
                        }`}
                      >
                        <Avatar src={preview || profile?.profile_pic_url} name={currentUsername} size="w-16 h-16" />
                        <div className="text-sm text-gray-300">
                          {file ? (
                            <>
                              <div className="text-white font-medium break-all">{file.name}</div>
                              <div className="text-xs text-gray-400">{(file.size / 1024).toFixed(0)} KB</div>
                            </>
                          ) : (
                            <>
                              <span className="text-purple-300 font-medium">Click to choose</span> or drag an image here
                            </>
                          )}
                        </div>
                        <input
                          ref={fileInput}
                          type="file"
                          accept={IMAGE_TYPES.join(',')}
                          className="hidden"
                          onChange={(e) => pickFile(e.target.files?.[0])}
                        />
                      </div>
                      {file && (
                        <div className="mt-4 flex gap-2">
                          <button onClick={handleUpload} disabled={uploading} className={primaryBtn}>
                            {uploading ? 'Uploading…' : 'Save picture'}
                          </button>
                          <button onClick={clearFile} className="px-4 py-2 text-gray-300 bg-white/10 rounded-md hover:bg-white/20">
                            Cancel
                          </button>
                        </div>
                      )}
                    </div>

                    <form onSubmit={handleUsernameUpdate} className={card}>
                      <h3 className="text-xl font-bold text-white mb-1">Username</h3>
                      <p className="text-xs text-gray-400 mb-4">3–16 characters: letters, numbers, “_” or “.”.</p>
                      <div className="flex gap-2">
                        <div className="relative flex-grow">
                          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500">@</span>
                          <input
                            type="text"
                            value={newUsername}
                            onChange={(e) => setNewUsername(e.target.value.trim())}
                            maxLength={16}
                            autoComplete="username"
                            required
                            className={`${inputCls} pl-8 ${newUsername && !usernameValid ? 'border-red-500/70' : ''}`}
                          />
                        </div>
                        <button type="submit" disabled={!usernameValid || !usernameChanged || savingUsername} className={primaryBtn}>
                          {savingUsername ? 'Saving…' : 'Save'}
                        </button>
                      </div>
                      {newUsername && !usernameValid && (
                        <p className="mt-2 text-xs text-red-300">That username doesn&apos;t meet the rules above.</p>
                      )}
                    </form>
                  </>
                )}

                {tab === 'security' && (
                  <form onSubmit={handlePasswordUpdate} className={`${card} space-y-4`}>
                    <div>
                      <h3 className="text-xl font-bold text-white mb-1">Change password</h3>
                      <p className="text-xs text-gray-400">
                        After 5 wrong attempts, password changes are locked for 15 minutes.
                      </p>
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-gray-300 mb-1">Current password</label>
                      <PasswordInput value={oldPassword} onChange={(e) => setOldPassword(e.target.value)} autoComplete="current-password" />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-gray-300 mb-1">New password</label>
                      <PasswordInput value={newPassword} onChange={(e) => setNewPassword(e.target.value)} autoComplete="new-password" />
                      {newPassword && (
                        <div className="mt-2">
                          <div className="flex gap-1">
                            {[0, 1, 2, 3, 4].map((i) => (
                              <div
                                key={i}
                                className={`h-1.5 flex-1 rounded-full ${
                                  i < strength.score
                                    ? strength.score <= 1
                                      ? 'bg-red-500'
                                      : strength.score <= 3
                                      ? 'bg-yellow-400'
                                      : 'bg-emerald-400'
                                    : 'bg-white/10'
                                }`}
                              />
                            ))}
                          </div>
                          <p className="text-xs text-gray-400 mt-1">Strength: {strength.label}</p>
                        </div>
                      )}
                      <ul className="mt-3 grid sm:grid-cols-2 gap-1 text-xs">
                        {checks.map((c) => (
                          <li key={c.label} className={c.ok ? 'text-emerald-300' : 'text-gray-500'}>
                            {c.ok ? '✓' : '○'} {c.label}
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-gray-300 mb-1">Confirm new password</label>
                      <PasswordInput value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} autoComplete="new-password" />
                      {confirmPassword && !passwordsMatch && <p className="mt-1 text-xs text-red-300">Passwords don&apos;t match.</p>}
                      {oldPassword && newPassword && oldPassword === newPassword && (
                        <p className="mt-1 text-xs text-red-300">New password must be different from the current one.</p>
                      )}
                    </div>
                    <button
                      type="submit"
                      disabled={!canChangePassword || savingPassword}
                      className="w-full py-3 font-bold text-white bg-gradient-to-r from-fuchsia-600 to-pink-600 rounded-md hover:opacity-90 transition-opacity disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      {savingPassword ? 'Updating…' : 'Change password'}
                    </button>
                    <p className="text-xs text-gray-500">
                      Forgot it? <Link href="/forgot-password" className="text-purple-300 hover:text-white">Reset by email</Link>
                    </p>
                  </form>
                )}

                {tab === 'danger' && (
                  <form onSubmit={handleDelete} className="p-6 rounded-xl border border-red-500/40 bg-red-950/20 space-y-4">
                    <div>
                      <h3 className="text-xl font-bold text-red-200 mb-1">Delete account</h3>
                      <p className="text-sm text-gray-300">
                        This permanently deletes your account and all your chats. It can&apos;t be undone.
                      </p>
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-gray-300 mb-1">Password</label>
                      <PasswordInput value={deletePassword} onChange={(e) => setDeletePassword(e.target.value)} autoComplete="current-password" />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-gray-300 mb-1">
                        Type <span className="font-mono text-red-300">DELETE</span> to confirm
                      </label>
                      <input value={deleteConfirm} onChange={(e) => setDeleteConfirm(e.target.value)} className={inputCls} />
                    </div>
                    <button
                      type="submit"
                      disabled={deleteConfirm !== 'DELETE' || !deletePassword || deleting}
                      className="px-5 py-2.5 font-semibold text-white bg-red-600 rounded-md hover:bg-red-700 disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      {deleting ? 'Deleting…' : 'Delete my account'}
                    </button>
                  </form>
                )}
              </motion.div>
            </AnimatePresence>
          </section>
        </div>
      </div>
    </main>
  );
}
