package com.jizura.app;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

/**
 * JIZURA 安卓主 Activity。
 *
 * <p>在 {@code super.onCreate()} **之前** 注册本地原生插件 {@link JizuraSaverPlugin}：
 * {@code BridgeActivity.onCreate()} 内部会用 {@code bridgeBuilder} 创建 Bridge，
 * 只有在此前注册，插件才会被加载进 Bridge。</p>
 */
public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // ★ 顺序关键：必须在 super.onCreate() 之前注册，否则插件不会进 Bridge
        registerPlugin(JizuraSaverPlugin.class);
        registerPlugin(JizuraAsrPlugin.class);
        registerPlugin(JizuraUpdaterPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
