package com.Regalia;

/*
 * Regalia - Permission Helper
 * Copyright (C) 2026 Regalia
 *
 * Permission check patterns derived from DroidFish (EngineOptionsDialog.java)
 * Copyright (C) Peter Österlund (original DroidFish logic)
 * Modifications Copyright (C) 2026 Regalia
 *
 * AI-GEN: AI assisted + DroidFish source code logic reference
 * This code was AI-assisted and has been reviewed for GPL v3 compliance.
 *
 * v1.2.0 Phase 73+: Extracted from StockfishNative.java to reduce God Module size.
 *                   Encapsulates all Android runtime permission checks and requests
 *                   invoked from JavaScript.
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program. If not, see <https://www.gnu.org/licenses/>.
 */

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Build;
import android.util.Log;

import java.lang.ref.WeakReference;

/**
 * PermissionHelper — 权限辅助类 (v1.2.0 Phase 73+)
 *
 * 职责:
 *   - 存储权限检查与请求（hasStoragePermission / requestStoragePermission）
 *   - 通知权限检查与请求（hasNotificationPermission / requestNotificationPermission）
 *
 * 兼容性:
 *   - Android 13+ (API 33+) 使用 POST_NOTIFICATIONS 运行时权限
 *   - Android 10+ (API 29+) scoped storage 下应用私有目录无需存储权限
 *   - Android 6-9 (API 23-28) 使用 WRITE_EXTERNAL_STORAGE / READ_EXTERNAL_STORAGE
 */
public class PermissionHelper {
    private static final String TAG = "PermissionHelper";

    // v1.2.1 round-10 (review-E P2): Named request codes for requestPermissions
    //   calls. Previously hardcoded as 1001 (storage) and 1003 (notification),
    //   which OVERLAPPED with SafPickerHelper's REQUEST_CODE_IMPORT_SETTINGS=1001
    //   and REQUEST_CODE_IMPORT_PGN=1003 (used for startActivityForResult). The
    //   overlap caused no functional bug because (a) requestPermissions and
    //   startActivityForResult dispatch through different Activity callbacks
    //   (onRequestPermissionsResult vs onActivityResult), and (b) MainActivity
    //   had no onRequestPermissionsResult handler — the permission dialog
    //   result was silently dropped (fixed in v1.2.4 round-84 / R77 FUNC-01:
    //   MainActivity now routes these codes to the JS layer). The disjoint
    //   3000-range is kept so the two code spaces stay visually distinct.
    // v1.2.4 round-84 (FUNC-01): package-visible so MainActivity's handler can
    //   match exactly these two codes without magic-number duplication.
    static final int REQUEST_CODE_STORAGE_PERMISSION = 3001;
    static final int REQUEST_CODE_NOTIFICATION_PERMISSION = 3002;

    private final Context context;
    private final WeakReference<Activity> activityRef;

    public PermissionHelper(Context context, WeakReference<Activity> activityRef) {
        this.context = context.getApplicationContext();
        this.activityRef = activityRef;
    }

    /**
     * 检查是否拥有存储权限。
     * Android 13+: 无需运行时存储权限，SAF 处理所有文件访问。
     * Android 10-12: scoped storage 下应用私有目录无需权限，但 File API 访问公共目录需 READ_EXTERNAL_STORAGE。
     * Android 6-9: 需要 WRITE_EXTERNAL_STORAGE。
     *
     * v1.2.4 round-84 (R77 ROB-14/FUNC-05): 私有外部目录免权限优先。本应用所有
     *   真实文件写入都落在应用私有外部目录（getExternalFilesDir —— 任意 API
     *   级别都无需运行时权限，见 FileIoHelper 的路径表），读取一律走 SAF；
     *   旧的 READ/WRITE_EXTERNAL_STORAGE 检查只对“公共目录 File API 直写”有意义，
     *   而本应用从不执行该操作。私有目录可用即返回 true，不再向调用方虚报
     *   “无权限”并诱发不必要的权限弹窗（R77 指控点）。私有目录不可用（外部
     *   存储被移除等）时回落到旧权限检查结果，仅作诊断信号。
     *
     * round-99 (Sonar S8491): two consecutive Javadoc comment blocks left the
     *   first one dangling; they are now ONE block.
     *
     * v1.2.4 round-94 (P1-27 triage): this method answers "is app-private
     *   storage AVAILABLE", NOT "was a runtime permission GRANTED". Every
     *   real save/load path in Regalia uses getFilesDir()/getExternalFilesDir()
     *   (permission-free on all API levels) or SAF. The legacy
     *   READ/WRITE_EXTERNAL_STORAGE request therefore buys nothing; this
     *   check must NOT be reworked into a grant check or a user who denies a
     *   needless permission would lose access to perfectly usable storage.
     */
    public boolean hasStoragePermission() {
        if (Build.VERSION.SDK_INT >= 33) {
            // Android 13+: 无需运行时存储权限——SAF 处理一切
            return true;
        }
        // v1.2.4 round-84 (ROB-14): app-private external dir needs NO runtime
        //   permission on ANY API level — its availability means every real
        //   save/load path in this app works.
        try {
            java.io.File privateDir = context.getExternalFilesDir(null);
            if (privateDir != null) {
                return true;
            }
        } catch (Throwable t) {
            Log.w(TAG, "getExternalFilesDir probe failed", t); // mobsf-ignore: android_logging
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            // Android 10-12: READ_EXTERNAL_STORAGE 对 File API 仍有效
            // FIX: 使用 checkSelfPermission() 而非 checkCallingOrSelfPermission()——
            //   在 @JavascriptInterface 上下文中，checkCallingOrSelfPermission() 使用
            //   WebView 的调用者身份，可能与应用自身 UID 不匹配，导致误报。
            return context.checkSelfPermission(Manifest.permission.READ_EXTERNAL_STORAGE)
                    == PackageManager.PERMISSION_GRANTED;
        }
        // Android 9 及以下: 检查 WRITE_EXTERNAL_STORAGE
        return context.checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE)
                == PackageManager.PERMISSION_GRANTED;
    }

    /**
     * 根据Android版本请求存储权限。
     * Android 9 及以下: WRITE_EXTERNAL_STORAGE
     * Android 10-12: READ_EXTERNAL_STORAGE（对 File API 仍有效）
     * Android 13+: 无需运行时权限——SAF 处理文件访问
     */
    public void requestStoragePermission() {
        final Activity activity = activityRef.get();
        if (activity == null) return;
        // v1.2.4 round-94 (P1-21): requestPermissions is a UI-thread API.
        //   This method is reached from a @JavascriptInterface call on the
        //   WebView JavaBridge thread. Every other Activity API in this repo
        //   (SafPickerHelper pickers, openStatsPage) already marshals to
        //   runOnUiThread; this one was the sole omission.
        activity.runOnUiThread(new Runnable() {
            @Override public void run() {
                try {
                    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
                        activity.requestPermissions(
                            new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE},
                            REQUEST_CODE_STORAGE_PERMISSION
                        );
                    } else if (Build.VERSION.SDK_INT < 33) {
                        activity.requestPermissions(
                            new String[]{Manifest.permission.READ_EXTERNAL_STORAGE},
                            REQUEST_CODE_STORAGE_PERMISSION
                        );
                    }
                    // Android 13+: 无需请求
                } catch (Throwable e) {
                    // v1.2.4 round-94: the JS side shows the bilingual
                    //   "permission request failed" toast via onPermissionResult.
                    Log.w(TAG, "requestStoragePermission failed", e);
                }
            }
        });
    }

    /**
     * 检查是否拥有通知权限。
     * Android 13+ (API 33+) 需要 POST_NOTIFICATIONS 运行时权限。
     * Android 12 及以下默认拥有通知权限。
     */
    public boolean hasNotificationPermission() {
        if (Build.VERSION.SDK_INT < 33) {
            return true;
        }
        return context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED;
    }

    /** 请求通知权限（Android 13+） */
    public void requestNotificationPermission() {
        if (Build.VERSION.SDK_INT < 33) {
            return;
        }
        Activity activity = activityRef.get();
        if (activity == null) {
            Log.w(TAG, "requestNotificationPermission: activity is null");
            return;
        }
        // v1.2.4 round-94 (P1-21): marshalled to the UI thread (see above).
        activity.runOnUiThread(new Runnable() {
            @Override public void run() {
                try {
                    activity.requestPermissions(
                        new String[]{Manifest.permission.POST_NOTIFICATIONS},
                        REQUEST_CODE_NOTIFICATION_PERMISSION
                    );
                } catch (Throwable e) {
                    Log.w(TAG, "requestNotificationPermission failed", e);
                }
            }
        });
    }

    /**
     * 检查设备是否有振动器。
     */
    public boolean hasVibrator() {
        try {
            // v1.2.3 round-44 (D8): API 31+ 弃用了 VIBRATOR_SERVICE 直接返回的
            //   Vibrator，改走 VibratorManager.getDefaultVibrator()；旧分支
            //   保留给 API 23-30。
            if (Build.VERSION.SDK_INT >= 31) {
                android.os.VibratorManager vm = (android.os.VibratorManager)
                        context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
                android.os.Vibrator v = (vm != null) ? vm.getDefaultVibrator() : null;
                return v != null && v.hasVibrator();
            }
            android.os.Vibrator v = (android.os.Vibrator)
                    context.getSystemService(Context.VIBRATOR_SERVICE);
            return v != null && v.hasVibrator();
        } catch (Throwable e) {
            return false;
        }
    }
}
