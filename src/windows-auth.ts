// Asks Windows to confirm that it is really the person at the keyboard,
// before Terra shows, copies, edits or exports a saved password.
//
// There is no native module and no administrator right: a short PowerShell
// script (started hidden, as the current user) shows Windows' own dialog.
//   1. Windows Hello (PIN, face, fingerprint) through UserConsentVerifier,
//      when it is set up on this computer.
//   2. Otherwise the normal Windows password dialog (credui), and the
//      password typed there is checked with LogonUser. It is never stored
//      or sent anywhere; it only lives in that PowerShell process.
// One successful check counts for a few minutes.
import { execFile } from 'node:child_process';
import type { BrowserWindow } from 'electron';

/** How long one successful check lasts. */
const REMEMBER_MS = 5 * 60 * 1000;
/** Give up (and say no) if nobody answers the dialog. */
const TIMEOUT_MS = 2 * 60 * 1000;

const SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class TerraCred {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct INFO { public int cbSize; public IntPtr hwndParent; public string pszMessageText; public string pszCaptionText; public IntPtr hbmBanner; }
  [DllImport("credui.dll", CharSet = CharSet.Unicode)]
  static extern int CredUIPromptForWindowsCredentials(ref INFO info, int authError, ref uint authPackage, IntPtr inBuf, uint inSize, out IntPtr outBuf, out uint outSize, ref bool save, int flags);
  [DllImport("credui.dll", CharSet = CharSet.Unicode)]
  static extern bool CredUnPackAuthenticationBuffer(int flags, IntPtr buf, uint size, StringBuilder user, ref int userLen, StringBuilder domain, ref int domainLen, StringBuilder pass, ref int passLen);
  [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  static extern bool LogonUser(string user, string domain, string pass, int type, int provider, out IntPtr token);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("ole32.dll")] static extern void CoTaskMemFree(IntPtr p);
  [DllImport("kernel32.dll")] static extern void RtlZeroMemory(IntPtr p, UIntPtr n);

  public static string Ask(long hwnd, string message) {
    var info = new INFO();
    info.cbSize = Marshal.SizeOf(info);
    info.hwndParent = new IntPtr(hwnd);
    info.pszCaptionText = "Terra";
    info.pszMessageText = message;
    uint package = 0;
    bool save = false;
    int authError = 0;
    for (int attempt = 0; attempt < 3; attempt++) {
      IntPtr buffer; uint size;
      // 0x200: only the account that is signed in now.
      int result = CredUIPromptForWindowsCredentials(ref info, authError, ref package, IntPtr.Zero, 0, out buffer, out size, ref save, 0x200);
      if (result != 0) return "denied";
      var user = new StringBuilder(513); var domain = new StringBuilder(513); var pass = new StringBuilder(513);
      int userLen = 513, domainLen = 513, passLen = 513;
      bool unpacked = CredUnPackAuthenticationBuffer(0, buffer, size, user, ref userLen, domain, ref domainLen, pass, ref passLen);
      RtlZeroMemory(buffer, new UIntPtr(size));
      CoTaskMemFree(buffer);
      if (!unpacked) return "error";
      string name = user.ToString(); string dom = domain.ToString();
      int slash = name.IndexOf('\\');
      if (dom.Length == 0 && slash > 0) { dom = name.Substring(0, slash); name = name.Substring(slash + 1); }
      IntPtr token;
      bool ok = LogonUser(name, dom.Length == 0 ? null : dom, pass.ToString(), 2, 0, out token);
      if (!ok && dom.Length > 0 && user.ToString().IndexOf('@') > 0) ok = LogonUser(user.ToString(), null, pass.ToString(), 2, 0, out token);
      pass.Clear();
      if (ok) { CloseHandle(token); return "ok"; }
      authError = 1326; // ERROR_LOGON_FAILURE: the dialog says the password was wrong
    }
    return "denied";
  }
}
'@
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Security.Credentials.UI.UserConsentVerifier, Windows.Security.Credentials.UI, ContentType = WindowsRuntime]
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -like 'IAsyncOperation*' })[0]
function Await($op, $type) { $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait(-1) | Out-Null; $t.Result }
$message = 'Confirm it is you to use your saved passwords.'
$available = Await ([Windows.Security.Credentials.UI.UserConsentVerifier]::CheckAvailabilityAsync()) ([Windows.Security.Credentials.UI.UserConsentVerifierAvailability])
if ($available -eq 'Available') {
  $result = Await ([Windows.Security.Credentials.UI.UserConsentVerifier]::RequestVerificationAsync($message)) ([Windows.Security.Credentials.UI.UserConsentVerificationResult])
  if ($result -eq 'Verified') { 'ok' } else { 'denied' }
} else {
  [TerraCred]::Ask(__HWND__, $message)
}
`;

let verifiedAt = 0;
let pending: Promise<boolean> | null = null;

/** The script as a base64 argument, so no quoting or file is needed. */
function encodedScript(window: BrowserWindow | null) {
  let hwnd = 0n;
  try {
    const handle = window?.getNativeWindowHandle();
    if (handle && handle.length >= 8) hwnd = handle.readBigUInt64LE(0);
    else if (handle && handle.length >= 4)
      hwnd = BigInt(handle.readUInt32LE(0));
  } catch {
    // No window to attach the dialog to: Windows shows it by itself.
  }
  return Buffer.from(
    SCRIPT.replace('__HWND__', hwnd.toString()),
    'utf16le',
  ).toString('base64');
}

function runDialog(window: BrowserWindow | null): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-EncodedCommand',
        encodedScript(window),
      ],
      { windowsHide: true, timeout: TIMEOUT_MS },
      (error, stdout) => {
        resolve(!error && stdout.trim().split(/\s+/).pop() === 'ok');
      },
    );
  });
}

/**
 * True when it is fine to show a password now: this is not Windows, a check
 * passed a moment ago, or the person just passed Windows' own check.
 */
export function confirmIdentity(
  window: BrowserWindow | null,
): Promise<boolean> {
  if (process.platform !== 'win32') return Promise.resolve(true);
  if (Date.now() - verifiedAt < REMEMBER_MS) return Promise.resolve(true);
  // Several clicks while the dialog is open share its answer.
  pending ??= runDialog(window).then((ok) => {
    pending = null;
    if (ok) verifiedAt = Date.now();
    return ok;
  });
  return pending;
}

/** Forget a passed check (the Passwords page was closed). */
export const forgetIdentity = () => {
  verifiedAt = 0;
};
