package com.nhokjin.admin;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.provider.Settings;
import android.text.InputType;
import android.text.TextUtils;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

public class MainActivity extends Activity {
    private static final int REQ_NOTIF_PERM = 101;
    private static final int REQ_FILE_CHOOSER = 102;

    private FrameLayout rootLayout;
    private ScrollView loginContainer;
    private LinearLayout dashboardContainer;

    private EditText usernameInput;
    private EditText passwordInput;
    private EditText serverUrlInput;
    private LinearLayout serverUrlWrap;
    private TextView loginErrorView;
    private Button loginSubmitBtn;

    private WebView webView;
    private ProgressBar loadingProgressBar;
    private TextView topStatusText;

    private ValueCallback<Uri[]> filePathCallback;

    private int dp(int value) {
        return Math.round(
            TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP,
                value,
                getResources().getDisplayMetrics()
            )
        );
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        NotificationHelper.ensureChannels(this);

        rootLayout = new FrameLayout(this);
        rootLayout.setBackgroundColor(Color.parseColor("#181A1F"));
        rootLayout.setFitsSystemWindows(true);

        buildLoginUi();
        buildDashboardUi();

        rootLayout.addView(loginContainer, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        ));
        rootLayout.addView(dashboardContainer, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        ));
        setContentView(rootLayout);

        String targetFromIntent = extractTargetUrl(getIntent());
        if (Prefs.hasSession(this)) {
            requestNotificationPermissionIfNeeded();
            OrderMonitorService.startServiceCompat(this);
            showDashboardUi(targetFromIntent);
        } else {
            showLoginUi();
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        String targetUrl = extractTargetUrl(intent);
        if (Prefs.hasSession(this)) {
            if (dashboardContainer.getVisibility() != View.VISIBLE) {
                showDashboardUi(targetUrl);
            } else if (targetUrl != null && !targetUrl.isEmpty()) {
                syncSessionCookie(Prefs.getBaseUrl(this), Prefs.getSessionToken(this));
                webView.loadUrl(targetUrl);
            }
        }
    }

    private String extractTargetUrl(Intent intent) {
        if (intent == null) return null;
        return intent.getStringExtra(NotificationHelper.EXTRA_TARGET_URL);
    }

    private void requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= 33) {
            if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIF_PERM);
            }
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_NOTIF_PERM && grantResults.length > 0) {
            if (grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                Toast.makeText(this, "Đã bật quyền thông báo chuông báo đơn mới!", Toast.LENGTH_SHORT).show();
                OrderMonitorService.startServiceCompat(this);
            } else {
                Toast.makeText(this, "Hãy cho phép thông báo trong Cài đặt để nhận chuông khi tắt màn hình.", Toast.LENGTH_LONG).show();
            }
        }
    }

    private void buildLoginUi() {
        loginContainer = new ScrollView(this);
        loginContainer.setFillViewport(true);
        loginContainer.setBackgroundColor(Color.parseColor("#181A1F"));

        LinearLayout outer = new LinearLayout(this);
        outer.setOrientation(LinearLayout.VERTICAL);
        outer.setGravity(Gravity.CENTER);
        outer.setPadding(dp(20), dp(24), dp(20), dp(24));

        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackgroundResource(R.drawable.bg_input);
        card.setPadding(dp(22), dp(24), dp(22), dp(24));

        ImageView logo = new ImageView(this);
        logo.setImageResource(R.mipmap.ic_launcher);
        LinearLayout.LayoutParams logoLp = new LinearLayout.LayoutParams(dp(72), dp(72));
        logoLp.gravity = Gravity.CENTER_HORIZONTAL;
        logoLp.bottomMargin = dp(12);
        card.addView(logo, logoLp);

        TextView title = new TextView(this);
        title.setText("NHOK JIN ADMIN");
        title.setTextColor(Color.parseColor("#FFFFFF"));
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 21);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        title.setGravity(Gravity.CENTER);
        card.addView(title);

        TextView sub = new TextView(this);
        sub.setText("App Quản Trị Điện Thoại & Chuông Báo Đơn 24/7");
        sub.setTextColor(Color.parseColor("#B6BCC8"));
        sub.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        sub.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams subLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
        );
        subLp.topMargin = dp(4);
        subLp.bottomMargin = dp(20);
        card.addView(sub, subLp);

        card.addView(makeLabel("Tên đăng nhập"));
        usernameInput = makeEditText("admin", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD);
        usernameInput.setText("admin");
        card.addView(usernameInput, makeFieldLp());

        card.addView(makeLabel("Mật khẩu quản trị"));
        passwordInput = makeEditText("Nhập mật khẩu admin...", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        card.addView(passwordInput, makeFieldLp());

        TextView toggleServerBtn = new TextView(this);
        toggleServerBtn.setText("⚙️ Cấu hình địa chỉ Server");
        toggleServerBtn.setTextColor(Color.parseColor("#D3D3D1"));
        toggleServerBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f);
        toggleServerBtn.setPadding(0, dp(4), 0, dp(8));
        card.addView(toggleServerBtn);

        serverUrlWrap = new LinearLayout(this);
        serverUrlWrap.setOrientation(LinearLayout.VERTICAL);
        serverUrlWrap.setVisibility(View.GONE);
        serverUrlWrap.addView(makeLabel("URL cửa hàng (Render / Tên miền)"));
        serverUrlInput = makeEditText("https://nhok-jin-shop.onrender.com", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        serverUrlInput.setText(Prefs.getBaseUrl(this));
        serverUrlWrap.addView(serverUrlInput, makeFieldLp());
        card.addView(serverUrlWrap);

        toggleServerBtn.setOnClickListener(v -> {
            serverUrlWrap.setVisibility(serverUrlWrap.getVisibility() == View.VISIBLE ? View.GONE : View.VISIBLE);
        });

        loginErrorView = new TextView(this);
        loginErrorView.setTextColor(Color.parseColor("#FCA5A5"));
        loginErrorView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        loginErrorView.setVisibility(View.GONE);
        LinearLayout.LayoutParams errLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
        );
        errLp.bottomMargin = dp(10);
        card.addView(loginErrorView, errLp);

        loginSubmitBtn = new Button(this);
        loginSubmitBtn.setText("ĐĂNG NHẬP & BẬT CHUÔNG");
        loginSubmitBtn.setTextColor(Color.parseColor("#181A1F"));
        loginSubmitBtn.setTypeface(Typeface.DEFAULT_BOLD);
        loginSubmitBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14.5f);
        loginSubmitBtn.setBackgroundResource(R.drawable.bg_btn_silver);
        loginSubmitBtn.setAllCaps(false);
        LinearLayout.LayoutParams btnLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, dp(48)
        );
        btnLp.topMargin = dp(6);
        card.addView(loginSubmitBtn, btnLp);

        TextView note = new TextView(this);
        note.setText("• Lưu đăng nhập 30 ngày không cần xác minh lại.\n• Tự động reo chuông + rung kể cả khi khóa màn hình.");
        note.setTextColor(Color.parseColor("#9AA1B0"));
        note.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        note.setLineSpacing(dp(3), 1.0f);
        LinearLayout.LayoutParams noteLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
        );
        noteLp.topMargin = dp(16);
        card.addView(note, noteLp);

        loginSubmitBtn.setOnClickListener(v -> performNativeLogin());

        LinearLayout.LayoutParams cardLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
        );
        outer.addView(card, cardLp);
        loginContainer.addView(outer);
    }

    private TextView makeLabel(String text) {
        TextView tv = new TextView(this);
        tv.setText(text);
        tv.setTextColor(Color.parseColor("#E5E7EB"));
        tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        tv.setTypeface(Typeface.DEFAULT_BOLD);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
        );
        lp.bottomMargin = dp(5);
        tv.setLayoutParams(lp);
        return tv;
    }

    private EditText makeEditText(String hint, int inputType) {
        EditText et = new EditText(this);
        et.setHint(hint);
        et.setHintTextColor(Color.parseColor("#6B7280"));
        et.setTextColor(Color.parseColor("#FFFFFF"));
        et.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        et.setInputType(inputType);
        et.setSingleLine(true);
        et.setBackgroundResource(R.drawable.bg_input);
        et.setPadding(dp(14), dp(11), dp(14), dp(11));
        return et;
    }

    private LinearLayout.LayoutParams makeFieldLp() {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
        );
        lp.bottomMargin = dp(14);
        return lp;
    }

    private void performNativeLogin() {
        String user = usernameInput.getText().toString().trim();
        String pass = passwordInput.getText().toString();
        String baseUrl = Prefs.normalizeBaseUrl(serverUrlInput.getText().toString());
        Prefs.setBaseUrl(this, baseUrl);

        if (user.isEmpty() || pass.isEmpty()) {
            loginErrorView.setText("Vui lòng nhập đầy đủ tên đăng nhập và mật khẩu.");
            loginErrorView.setVisibility(View.VISIBLE);
            return;
        }

        loginErrorView.setVisibility(View.GONE);
        loginSubmitBtn.setEnabled(false);
        loginSubmitBtn.setText("Đang kết nối...");

        new Thread(() -> {
            HttpURLConnection conn = null;
            try {
                URL url = new URL(baseUrl + "/api/admin/mobile-login");
                conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod("POST");
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(15000);
                conn.setDoOutput(true);
                conn.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
                conn.setRequestProperty("X-NJ-App", "android-admin");
                conn.setRequestProperty("Accept", "application/json");

                JSONObject payload = new JSONObject();
                payload.put("username", user);
                payload.put("password", pass);
                byte[] outBytes = payload.toString().getBytes(StandardCharsets.UTF_8);
                try (OutputStream os = conn.getOutputStream()) {
                    os.write(outBytes);
                }

                int code = conn.getResponseCode();
                InputStream is = (code >= 200 && code < 300) ? conn.getInputStream() : conn.getErrorStream();
                String respStr = readAll(is);
                JSONObject json = new JSONObject(respStr.isEmpty() ? "{}" : respStr);

                if (code >= 200 && code < 300 && json.has("token")) {
                    String token = json.getString("token");
                    String adminPath = json.optString("admin_path", Prefs.DEFAULT_ADMIN_PATH);
                    JSONObject adminObj = json.optJSONObject("admin");
                    String fullName = adminObj != null ? adminObj.optString("full_name", "Quản trị viên") : "Quản trị viên";

                    Prefs.saveSession(MainActivity.this, token, fullName, adminPath);

                    runOnUiThread(() -> {
                        passwordInput.setText("");
                        loginSubmitBtn.setEnabled(true);
                        loginSubmitBtn.setText("ĐĂNG NHẬP & BẬT CHUÔNG");
                        requestNotificationPermissionIfNeeded();
                        OrderMonitorService.startServiceCompat(MainActivity.this);
                        showDashboardUi(null);
                        Toast.makeText(MainActivity.this, "Đăng nhập & bật chuông 24/7 thành công!", Toast.LENGTH_SHORT).show();
                    });
                } else {
                    String errMsg = json.optString("error", "Đăng nhập thất bại (HTTP " + code + ").");
                    runOnUiThread(() -> {
                        loginErrorView.setText(errMsg);
                        loginErrorView.setVisibility(View.VISIBLE);
                        loginSubmitBtn.setEnabled(true);
                        loginSubmitBtn.setText("ĐĂNG NHẬP & BẬT CHUÔNG");
                    });
                }
            } catch (Exception e) {
                runOnUiThread(() -> {
                    loginErrorView.setText("Không thể kết nối tới server (" + e.getMessage() + ").");
                    loginErrorView.setVisibility(View.VISIBLE);
                    loginSubmitBtn.setEnabled(true);
                    loginSubmitBtn.setText("ĐĂNG NHẬP & BẬT CHUÔNG");
                });
            } finally {
                if (conn != null) conn.disconnect();
            }
        }).start();
    }

    private static String readAll(InputStream is) {
        if (is == null) return "";
        try (BufferedReader br = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8))) {
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = br.readLine()) != null) sb.append(line);
            return sb.toString();
        } catch (Exception ignored) {
            return "";
        }
    }

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    private void buildDashboardUi() {
        dashboardContainer = new LinearLayout(this);
        dashboardContainer.setOrientation(LinearLayout.VERTICAL);
        dashboardContainer.setBackgroundColor(Color.parseColor("#181A1F"));

        // Native dark top bar (44dp)
        LinearLayout topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        topBar.setBackgroundColor(Color.parseColor("#181A1F"));
        topBar.setPadding(dp(12), dp(6), dp(8), dp(6));

        topStatusText = new TextView(this);
        topStatusText.setText("🟢 NJ Admin · Chuông 24/7");
        topStatusText.setTextColor(Color.parseColor("#F4F5F8"));
        topStatusText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        topStatusText.setTypeface(Typeface.DEFAULT_BOLD);
        topStatusText.setSingleLine(true);
        topStatusText.setEllipsize(TextUtils.TruncateAt.END);
        LinearLayout.LayoutParams titleLp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1.0f);
        topBar.addView(topStatusText, titleLp);

        Button testBellBtn = makeTopBarBtn("🔊 Chuông");
        testBellBtn.setOnClickListener(v -> {
            NotificationHelper.showTestBellNotification(this);
            Toast.makeText(this, "Đã phát chuông thử & thông báo!", Toast.LENGTH_SHORT).show();
        });
        topBar.addView(testBellBtn);

        Button refreshBtn = makeTopBarBtn("↻");
        refreshBtn.setOnClickListener(v -> {
            syncSessionCookie(Prefs.getBaseUrl(this), Prefs.getSessionToken(this));
            webView.reload();
        });
        topBar.addView(refreshBtn);

        Button settingsBtn = makeTopBarBtn("⚙️");
        settingsBtn.setOnClickListener(v -> openNativeSettingsDialog());
        topBar.addView(settingsBtn);

        dashboardContainer.addView(topBar, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, dp(46)
        ));

        View divider = new View(this);
        divider.setBackgroundColor(Color.parseColor("#343944"));
        dashboardContainer.addView(divider, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, dp(1)
        ));

        loadingProgressBar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        loadingProgressBar.setMax(100);
        loadingProgressBar.setVisibility(View.GONE);
        dashboardContainer.addView(loadingProgressBar, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, dp(3)
        ));

        webView = new WebView(this);
        WebSettings ws = webView.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        ws.setDatabaseEnabled(true);
        ws.setAllowFileAccess(false);
        ws.setCacheMode(WebSettings.LOAD_DEFAULT);

        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true);

        webView.addJavascriptInterface(new NjAndroidBridge(), "NjAndroidApp");

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                if (newProgress >= 100) {
                    loadingProgressBar.setVisibility(View.GONE);
                } else {
                    loadingProgressBar.setVisibility(View.VISIBLE);
                    loadingProgressBar.setProgress(newProgress);
                }
            }

            @Override
            public boolean onShowFileChooser(
                WebView view,
                ValueCallback<Uri[]> filePathCb,
                FileChooserParams fileChooserParams
            ) {
                if (filePathCallback != null) {
                    filePathCallback.onReceiveValue(null);
                }
                filePathCallback = filePathCb;
                try {
                    Intent pick = new Intent(Intent.ACTION_GET_CONTENT);
                    pick.addCategory(Intent.CATEGORY_OPENABLE);
                    pick.setType("image/*");
                    pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                    startActivityForResult(Intent.createChooser(pick, "Chọn ảnh sản phẩm"), REQ_FILE_CHOOSER);
                    return true;
                } catch (Exception e) {
                    filePathCallback = null;
                    return false;
                }
            }
        });

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String urlStr = uri != null ? uri.toString() : "";
                if (urlStr.startsWith("tel:") || urlStr.startsWith("mailto:") || urlStr.contains("zalo.me")) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, uri));
                    } catch (Exception ignored) {
                    }
                    return true;
                }
                if (urlStr.contains("/verify") && Prefs.hasSession(MainActivity.this)) {
                    syncSessionCookie(Prefs.getBaseUrl(MainActivity.this), Prefs.getSessionToken(MainActivity.this));
                    view.loadUrl(Prefs.getBaseUrl(MainActivity.this) + Prefs.getAdminPath(MainActivity.this));
                    return true;
                }
                return false;
            }
        });

        dashboardContainer.addView(webView, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, 0, 1.0f
        ));
    }

    private Button makeTopBarBtn(String text) {
        Button b = new Button(this);
        b.setText(text);
        b.setTextColor(Color.parseColor("#E4E4E0"));
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f);
        b.setBackgroundResource(R.drawable.bg_input);
        b.setAllCaps(false);
        b.setMinWidth(0);
        b.setMinimumWidth(0);
        b.setPadding(dp(10), dp(4), dp(10), dp(4));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, dp(32)
        );
        lp.leftMargin = dp(6);
        b.setLayoutParams(lp);
        return b;
    }

    private void syncSessionCookie(String baseUrl, String token) {
        if (token == null || token.isEmpty()) return;
        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setAcceptThirdPartyCookies(webView, true);
        String cookieVal = "nj_admin_session=" + token + "; Path=/; Max-Age=2592000; SameSite=Lax"
            + (baseUrl.startsWith("https://") ? "; Secure" : "");
        cm.setCookie(baseUrl, cookieVal);
        cm.flush();
    }

    private void showLoginUi() {
        loginContainer.setVisibility(View.VISIBLE);
        dashboardContainer.setVisibility(View.GONE);
    }

    private void showDashboardUi(String optionalTargetUrl) {
        loginContainer.setVisibility(View.GONE);
        dashboardContainer.setVisibility(View.VISIBLE);

        String baseUrl = Prefs.getBaseUrl(this);
        String token = Prefs.getSessionToken(this);
        syncSessionCookie(baseUrl, token);

        String target = (optionalTargetUrl != null && !optionalTargetUrl.isEmpty())
            ? optionalTargetUrl
            : (baseUrl + Prefs.getAdminPath(this));
        webView.loadUrl(target);
    }

    private void openNativeSettingsDialog() {
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        layout.setPadding(dp(20), dp(14), dp(20), dp(8));

        CheckBox orderSoundCb = new CheckBox(this);
        orderSoundCb.setText("🔔 Chuông & rung khi có đơn COD mới");
        orderSoundCb.setChecked(Prefs.isOrderSoundEnabled(this));
        layout.addView(orderSoundCb);

        CheckBox chatSoundCb = new CheckBox(this);
        chatSoundCb.setText("💬 Chuông khi khách nhắn tin trên web");
        chatSoundCb.setChecked(Prefs.isChatSoundEnabled(this));
        layout.addView(chatSoundCb);

        Button batteryBtn = new Button(this);
        batteryBtn.setText("⚡ Tắt giới hạn pin để chạy ngầm 24/7");
        batteryBtn.setAllCaps(false);
        batteryBtn.setOnClickListener(v -> openBatteryOptimizationSettings());
        LinearLayout.LayoutParams batLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
        );
        batLp.topMargin = dp(10);
        layout.addView(batteryBtn, batLp);

        Button changeServerBtn = new Button(this);
        changeServerBtn.setText("🌐 Đăng xuất & đổi địa chỉ Server");
        changeServerBtn.setAllCaps(false);
        changeServerBtn.setOnClickListener(v -> performNativeLogout());
        LinearLayout.LayoutParams srvLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
        );
        srvLp.topMargin = dp(8);
        layout.addView(changeServerBtn, srvLp);

        new AlertDialog.Builder(this)
            .setTitle("Cài đặt App NJ Admin")
            .setView(layout)
            .setPositiveButton("Lưu", (d, w) -> {
                Prefs.setOrderSoundEnabled(this, orderSoundCb.isChecked());
                Prefs.setChatSoundEnabled(this, chatSoundCb.isChecked());
                Toast.makeText(this, "Đã lưu cài đặt chuông!", Toast.LENGTH_SHORT).show();
            })
            .setNegativeButton("Đóng", null)
            .show();
    }

    private void openBatteryOptimizationSettings() {
        try {
            PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
            if (pm != null && !pm.isIgnoringBatteryOptimizations(getPackageName())) {
                Intent i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
                i.setData(Uri.parse("package:" + getPackageName()));
                startActivity(i);
                return;
            }
            startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
        } catch (Exception e) {
            try {
                startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.parse("package:" + getPackageName())));
            } catch (Exception ignored) {
            }
        }
    }

    private void performNativeLogout() {
        Prefs.clearSession(this);
        OrderMonitorService.stopServiceCompat(this);
        CookieManager.getInstance().removeAllCookies(null);
        CookieManager.getInstance().flush();
        showLoginUi();
        Toast.makeText(this, "Đã đăng xuất App NJ Admin.", Toast.LENGTH_SHORT).show();
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQ_FILE_CHOOSER) {
            if (filePathCallback == null) return;
            Uri[] results = null;
            if (resultCode == RESULT_OK && data != null) {
                ClipData clipData = data.getClipData();
                if (clipData != null && clipData.getItemCount() > 0) {
                    List<Uri> uris = new ArrayList<>();
                    for (int i = 0; i < clipData.getItemCount(); i++) {
                        Uri u = clipData.getItemAt(i).getUri();
                        if (u != null) uris.add(u);
                    }
                    results = uris.toArray(new Uri[0]);
                } else if (data.getData() != null) {
                    results = new Uri[]{data.getData()};
                }
            }
            filePathCallback.onReceiveValue(results);
            filePathCallback = null;
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    public void onBackPressed() {
        if (dashboardContainer.getVisibility() == View.VISIBLE && webView.canGoBack()) {
            webView.goBack();
            return;
        }
        super.onBackPressed();
    }

    public class NjAndroidBridge {
        @JavascriptInterface
        public boolean isNativeApp() {
            return true;
        }

        @JavascriptInterface
        public void testBell() {
            runOnUiThread(() -> NotificationHelper.showTestBellNotification(MainActivity.this));
        }

        @JavascriptInterface
        public void onLogout() {
            runOnUiThread(MainActivity.this::performNativeLogout);
        }
    }
}
