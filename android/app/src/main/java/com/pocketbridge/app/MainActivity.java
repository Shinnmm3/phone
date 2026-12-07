package com.pocketbridge.app;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.view.Gravity;
import android.view.View;
import android.view.inputmethod.InputMethodManager;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.security.SecureRandom;
import java.util.TimeZone;
import java.util.List;
import java.util.ArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class MainActivity extends Activity {
  private static final int INK = Color.rgb(32,57,47), MUTED = Color.rgb(111,132,116), GREEN = Color.rgb(41,76,58), PAPER = Color.rgb(248,249,246);
  private final Handler handler = new Handler(Looper.getMainLooper());
  private final ExecutorService worker = Executors.newSingleThreadExecutor();
  private SharedPreferences prefs;
  private String base = "", key = "", activeRequest;
  private boolean foreground, connected, busy;
  private TextView status, keyText, instructions;
  private EditText serverInput;
  private Button connectButton;
  private LinearLayout requests;
  private LocationListener locationListener;
  private final Runnable poll = new Runnable() { public void run() { if (!foreground) return; if (!base.isEmpty() && !busy) pollServer(); handler.postDelayed(this, 3000); } };

  @Override public void onCreate(Bundle state) {
    super.onCreate(state); prefs = getSharedPreferences("pocket", MODE_PRIVATE); base = prefs.getString("base", ""); key = prefs.getString("key", "");
    getWindow().setStatusBarColor(PAPER); getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR); buildUi();
  }
  @Override protected void onResume() { super.onResume(); foreground = true; handler.removeCallbacks(poll); handler.post(poll); }
  @Override protected void onPause() { foreground = false; handler.removeCallbacks(poll); super.onPause(); }
  @Override protected void onDestroy() { handler.removeCallbacksAndMessages(null); worker.shutdownNow(); super.onDestroy(); }
  private int dp(int n) { return (int)(n * getResources().getDisplayMetrics().density + .5f); }
  private GradientDrawable bg(int color, int radius) { GradientDrawable d = new GradientDrawable(); d.setColor(color); d.setCornerRadius(dp(radius)); return d; }
  private TextView text(String s, int size, int color, boolean bold) { TextView t = new TextView(this); t.setText(s); t.setTextSize(size); t.setTextColor(color); if (bold) t.setTypeface(Typeface.DEFAULT, Typeface.BOLD); return t; }
  private void add(LinearLayout root, View view, int top) { LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(-1, -2); p.topMargin = dp(top); root.addView(view, p); }
  private Button button(String label, boolean primary) { Button b = new Button(this); b.setText(label); b.setAllCaps(false); b.setTextSize(14); b.setTextColor(primary ? Color.WHITE : GREEN); b.setBackground(bg(primary ? GREEN : Color.rgb(230,240,225), 10)); b.setPadding(dp(12), dp(10), dp(12), dp(10)); return b; }
  private LinearLayout card() { LinearLayout l = new LinearLayout(this); l.setOrientation(LinearLayout.VERTICAL); l.setPadding(dp(20),dp(20),dp(20),dp(20)); l.setBackground(bg(Color.WHITE, 14)); return l; }
  private void buildUi() {
    ScrollView scroll = new ScrollView(this); scroll.setFillViewport(true); scroll.setBackgroundColor(PAPER);
    LinearLayout root = new LinearLayout(this); root.setOrientation(LinearLayout.VERTICAL); root.setPadding(dp(22),dp(26),dp(22),dp(40)); scroll.addView(root); setContentView(scroll);
    TextView brand = text("✳  pocket.", 25, GREEN, true); add(root, brand, 0);
    TextView tag = text("YOUR PHONE COMPANION", 10, MUTED, true); tag.setLetterSpacing(.14f); add(root, tag, 34);
    TextView title = text("Your phone and Claude,\ncloser together.", 30, INK, true); title.setLineSpacing(dp(2), 1); add(root, title, 12);
    TextView subtitle = text("A little bridge for your Vivo Y19s. You choose what to share.", 14, MUTED, false); subtitle.setLineSpacing(dp(2),1); add(root, subtitle, 12);
    LinearLayout device = card(); device.setBackground(bg(Color.rgb(233,243,227), 14)); add(root, device, 25);
    add(device, text("YOUR COMPANION", 10, MUTED, true), 0); add(device, text("Ready when you are ✳", 22, INK, true), 9);
    status = text("Not connected", 13, MUTED, false); add(device, status, 8);
    LinearLayout setup = card(); add(root, setup, 16); add(setup, text("01  Connect your bridge", 17, INK, true), 0);
    add(setup, text("Enter the public HTTPS address of your Pocket Bridge server. Keep this app open to receive requests.", 13, MUTED, false), 10);
    serverInput = new EditText(this); serverInput.setSingleLine(true); serverInput.setTextSize(14); serverInput.setHint("https://your-server.example"); serverInput.setInputType(android.text.InputType.TYPE_CLASS_TEXT | android.text.InputType.TYPE_TEXT_VARIATION_URI); serverInput.setText(base); add(setup, serverInput, 14);
    connectButton = button("Connect", true); connectButton.setOnClickListener(v -> connect()); add(setup, connectButton, 12);
    instructions = text("", 13, MUTED, false); add(setup, instructions, 14);
    keyText = text("", 12, INK, false); keyText.setTextIsSelectable(true); add(setup, keyText, 10);
    Button copyUrl = button("Copy MCP URL", false); copyUrl.setOnClickListener(v -> copy(base.isEmpty() ? "" : base + "/mcp")); add(setup, copyUrl, 12);
    Button copyKey = button("Copy private connection key", false); copyKey.setOnClickListener(v -> copy(key)); add(setup, copyKey, 8);
    Button reset = button("Disconnect & reset", false); reset.setOnClickListener(v -> confirmReset()); add(setup, reset, 8);
    LinearLayout inbox = card(); add(root, inbox, 16); add(inbox, text("02  Requests from Claude", 17, INK, true), 0); add(inbox, text("Location, clipboard and app opening requests need your approval.", 13, MUTED, false), 10);
    requests = new LinearLayout(this); requests.setOrientation(LinearLayout.VERTICAL); add(inbox, requests, 15); renderRequests(new JSONArray()); updateUi();
  }
  private void updateUi() {
    boolean configured = !base.isEmpty(); serverInput.setEnabled(!configured); connectButton.setEnabled(!configured); connectButton.setAlpha(configured ? .5f : 1f);
    instructions.setText(configured ? "Add the MCP URL as a custom connector in Claude. When asked, paste your private connection key." : "After connecting, copy the MCP URL and key into Claude’s connector setup.");
    keyText.setText(configured ? "Your connection key is private. Use the button below to copy it." : "No connection key yet.");
    status.setText(configured ? (connected ? "●  Connected · keep this app open" : "○  Connecting or offline") : "○  Not connected");
  }
  private void copy(String value) { if (value.isEmpty()) { toast("Connect to a server first."); return; } ((ClipboardManager)getSystemService(CLIPBOARD_SERVICE)).setPrimaryClip(ClipData.newPlainText("Pocket Bridge", value)); toast("Copied to clipboard"); }
  private void toast(String message) { Toast.makeText(this, message, Toast.LENGTH_LONG).show(); }
  private void connect() {
    try {
      URI uri = new URI(serverInput.getText().toString().trim());
      if (!"https".equalsIgnoreCase(uri.getScheme()) || uri.getHost() == null || uri.getUserInfo() != null || uri.getQuery() != null || uri.getFragment() != null || (uri.getPath() != null && !uri.getPath().isEmpty() && !"/".equals(uri.getPath()))) throw new IllegalArgumentException();
      String newBase = new URI("https", null, uri.getHost(), uri.getPort(), null, null, null).toString();
      byte[] bytes = new byte[32]; new SecureRandom().nextBytes(bytes); String newKey = Base64.encodeToString(bytes, Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING);
      base = newBase; key = newKey; prefs.edit().putString("base",base).putString("key",key).apply();
      ((InputMethodManager)getSystemService(INPUT_METHOD_SERVICE)).hideSoftInputFromWindow(serverInput.getWindowToken(),0); updateUi(); pollServer();
    } catch (Exception e) { toast("Enter a public HTTPS server address, without a path."); }
  }
  private JSONObject call(String server, String deviceKey, String path, JSONObject data) throws Exception {
    HttpURLConnection connection = (HttpURLConnection)new URL(server + path).openConnection(); connection.setConnectTimeout(8000); connection.setReadTimeout(8000); connection.setInstanceFollowRedirects(false); connection.setRequestProperty("Authorization", "Bearer " + deviceKey);
    if (data != null) { connection.setRequestMethod("POST"); connection.setRequestProperty("Content-Type", "application/json"); connection.setDoOutput(true); try (OutputStream out = connection.getOutputStream()) { out.write(data.toString().getBytes("UTF-8")); } }
    int code = connection.getResponseCode(); if (code < 200 || code >= 300) { connection.disconnect(); throw new Exception("Server returned " + code); }
    ByteArrayOutputStream out = new ByteArrayOutputStream(); try (InputStream in = connection.getInputStream()) { byte[] buffer = new byte[4096]; int n; while ((n = in.read(buffer)) != -1) { if (out.size() + n > 65536) throw new Exception("Response too large"); out.write(buffer, 0, n); } } finally { connection.disconnect(); }
    return new JSONObject(out.toString("UTF-8"));
  }
  private void pollServer() {
    if (busy || base.isEmpty()) return; busy = true; String server = base, deviceKey = key;
    worker.execute(() -> { try {
      JSONObject info = new JSONObject().put("platform", "Android app").put("timeZone", TimeZone.getDefault().getID()).put("capabilities", new JSONArray().put("open_app")); call(server,deviceKey,"/api/device",info); JSONObject response = call(server,deviceKey,"/api/requests",null); JSONArray items = response.getJSONArray("requests");
      runOnUiThread(() -> { busy = false; if (!server.equals(base) || isFinishing()) return; connected = true; updateUi(); renderRequests(items); });
    } catch (Exception e) { runOnUiThread(() -> { busy = false; if (!server.equals(base) || isFinishing()) return; connected = false; updateUi(); }); } });
  }
  private void renderRequests(JSONArray items) {
    requests.removeAllViews(); if (items.length() == 0) { add(requests, text("✳  All quiet for now. Requests will appear here.", 13, MUTED, false), 0); return; }
    for (int i=0; i<items.length(); i++) { JSONObject item = items.optJSONObject(i); if (item == null) continue; String id = item.optString("id"), type = item.optString("type"), appName = item.optString("appName"); if (!type.equals("request_location") && !type.equals("request_clipboard") && !type.equals("request_open_app")) continue;
      LinearLayout row = new LinearLayout(this); row.setOrientation(LinearLayout.VERTICAL); row.setPadding(dp(14),dp(14),dp(14),dp(14)); row.setBackground(bg(Color.rgb(241,247,238),10)); add(requests,row,i == 0 ? 0 : 10);
      String requestTitle = type.equals("request_location") ? "Claude is asking for your location" : type.equals("request_clipboard") ? "Claude is asking for clipboard text" : "Claude wants to open: " + appName;
      add(row,text(requestTitle,14,INK,true),0); add(row,text("Approve only if you want to. Requests expire after one minute.",12,MUTED,false),7);
      Button allow = button("Approve", true); allow.setEnabled(activeRequest == null); allow.setOnClickListener(v -> approve(id,type,appName)); add(row,allow,12);
      Button deny = button("Decline", false); deny.setEnabled(activeRequest == null); deny.setOnClickListener(v -> { if (activeRequest == null) respond(id,false,""); }); add(row,deny,8);
    }
  }
  private void approve(String id, String type, String appName) {
    if (activeRequest != null) return; activeRequest = id;
    if (type.equals("request_open_app")) { openApp(id, appName); return; }
    if (type.equals("request_clipboard")) {
      ClipboardManager clipboard = (ClipboardManager)getSystemService(CLIPBOARD_SERVICE); ClipData clip = clipboard.getPrimaryClip();
      if (clip == null || clip.getItemCount() == 0) { toast("Clipboard is empty or unavailable."); respond(id,false,""); return; }
      CharSequence value = clip.getItemAt(0).getText(); if (value == null) { toast("Clipboard does not contain text."); respond(id,false,""); return; } respond(id,true,value.toString());
    } else if (checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED) requestPermissions(new String[]{Manifest.permission.ACCESS_COARSE_LOCATION}, 1);
    else locate();
  }
  private void openApp(String id, String appName) {
    PackageManager manager = getPackageManager();
    Intent launcher = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
    List<ResolveInfo> matches = new ArrayList<>();
    List<String> labels = new ArrayList<>();
    for (ResolveInfo info : manager.queryIntentActivities(launcher, 0)) {
      if (info.activityInfo == null || !info.activityInfo.exported || !info.activityInfo.enabled) continue;
      String label = info.loadLabel(manager).toString();
      if (label.equalsIgnoreCase(appName) || info.activityInfo.packageName.equalsIgnoreCase(appName)) {
        matches.add(info); labels.add(label + " (" + info.activityInfo.packageName + ")");
      }
    }
    if (matches.isEmpty()) { toast("No launchable app found with that exact name."); respond(id,false,""); return; }
    new AlertDialog.Builder(this).setTitle("Choose the app to open")
      .setItems(labels.toArray(new String[0]), (dialog, index) -> {
        ResolveInfo selected = matches.get(index);
        claimAndOpen(id, selected, labels.get(index));
      })
      .setNegativeButton("Decline", (dialog, which) -> respond(id,false,""))
      .setOnCancelListener(dialog -> respond(id,false,""))
      .show();
  }
  private void claimAndOpen(String id, ResolveInfo selected, String label) {
    String server = base, deviceKey = key;
    worker.execute(() -> {
      try {
        call(server,deviceKey,"/api/claim",new JSONObject().put("id",id));
        runOnUiThread(() -> {
          if (!foreground || !id.equals(activeRequest)) { respond(id,false,""); return; }
          Intent launch = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
            .setClassName(selected.activityInfo.packageName, selected.activityInfo.name);
          try { startActivity(launch); respond(id,true,"Opened " + label); }
          catch (Exception e) { toast("Could not open that app."); respond(id,false,""); }
        });
      } catch (Exception e) { runOnUiThread(() -> { activeRequest = null; toast("Request expired or could not be verified."); pollServer(); }); }
    });
  }
  @Override public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) { super.onRequestPermissionsResult(requestCode,permissions,grantResults); if (requestCode == 1 && activeRequest != null) { if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) locate(); else { toast("Location permission was not granted."); respond(activeRequest,false,""); } } }
  private void locate() {
    final String id = activeRequest; LocationManager manager = (LocationManager)getSystemService(LOCATION_SERVICE);
    try {
      if (!manager.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) throw new Exception();
      locationListener = new LocationListener() { @Override public void onLocationChanged(Location location) { if (!id.equals(activeRequest)) return; manager.removeUpdates(this); locationListener = null; try { respond(id,true,new JSONObject().put("latitude",location.getLatitude()).put("longitude",location.getLongitude()).put("accuracyMeters",location.getAccuracy()).toString()); } catch (Exception e) { respond(id,false,""); } } };
      manager.requestSingleUpdate(LocationManager.NETWORK_PROVIDER,locationListener,Looper.getMainLooper());
      handler.postDelayed(() -> { if (id.equals(activeRequest) && locationListener != null) { manager.removeUpdates(locationListener); locationListener = null; toast("Could not get a fresh location."); respond(id,false,""); } }, 20000);
    } catch (Exception e) { toast("Turn on location and try again."); respond(id,false,""); }
  }
  private void respond(String id, boolean approved, String result) {
    activeRequest = id; String server = base, deviceKey = key;
    worker.execute(() -> { try { call(server,deviceKey,"/api/respond",new JSONObject().put("id",id).put("approved",approved).put("result",result)); runOnUiThread(() -> { activeRequest = null; toast(approved ? "Shared with Claude" : "Request declined"); pollServer(); }); } catch (Exception e) { runOnUiThread(() -> { activeRequest = null; toast("Request expired or could not be sent."); pollServer(); }); } });
  }
  private void confirmReset() { if (base.isEmpty()) { toast("No connection to reset."); return; } new AlertDialog.Builder(this).setTitle("Disconnect this phone?").setMessage("This revokes Claude's access and creates a new key next time.").setNegativeButton("Cancel", null).setPositiveButton("Disconnect", (dialog, which) -> { String server=base, deviceKey=key; worker.execute(() -> { try { call(server,deviceKey,"/api/disconnect",new JSONObject()); runOnUiThread(() -> { base=""; key=""; connected=false; prefs.edit().clear().apply(); serverInput.setText(""); renderRequests(new JSONArray()); updateUi(); }); } catch (Exception e) { runOnUiThread(() -> toast("Could not disconnect. Check the server connection and try again.")); } }); }).show(); }
}
