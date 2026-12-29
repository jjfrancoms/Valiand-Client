package dev.valiand.client;

import dev.valiand.client.config.ClientConfig;
import dev.valiand.client.metrics.CombatMetrics;
import dev.valiand.client.metrics.FrameMetrics;
import dev.valiand.client.optimization.ParticleBudget;
import dev.valiand.client.optimization.VanillaOptimizer;
import dev.valiand.client.optimization.OptimizationProfile;
import dev.valiand.client.ui.PerformanceHud;
import dev.valiand.client.ui.ConfigScreen;
import com.mojang.blaze3d.platform.InputConstants;
import net.fabricmc.api.ClientModInitializer;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents;
import net.fabricmc.fabric.api.client.keybinding.v1.KeyBindingHelper;
import net.fabricmc.fabric.api.client.rendering.v1.hud.HudElementRegistry;
import net.minecraft.client.KeyMapping;
import net.minecraft.resources.Identifier;
import org.lwjgl.glfw.GLFW;

public final class ValiandClient implements ClientModInitializer {
    public static final String MOD_ID = "valiand_client";
    private boolean initialProfileApplied;
    private String activeServer = "";

    @Override
    public void onInitializeClient() {
        ClientConfig.load();
        KeyMapping.Category category = KeyMapping.Category.register(
                Identifier.fromNamespaceAndPath(MOD_ID, "controls")
        );
        KeyMapping openMenu = KeyBindingHelper.registerKeyBinding(new KeyMapping(
                "key.valiand_client.open_menu", InputConstants.Type.KEYSYM, GLFW.GLFW_KEY_RIGHT_SHIFT, category
        ));
        KeyMapping captureMode = KeyBindingHelper.registerKeyBinding(new KeyMapping(
                "key.valiand_client.capture_mode", InputConstants.Type.KEYSYM, GLFW.GLFW_KEY_F8, category
        ));
        ClientTickEvents.END_CLIENT_TICK.register(client -> {
            if (!initialProfileApplied && client.options != null) {
                VanillaOptimizer.apply(client);
                initialProfileApplied = true;
            }
            String server = client.getCurrentServer() == null ? "" : client.getCurrentServer().ip;
            if (!server.equals(activeServer)) {
                activeServer = server;
                String profile = ClientConfig.get().serverProfiles.get(server);
                if (profile != null) {
                    try { OptimizationProfile.valueOf(profile).apply(ClientConfig.get()); VanillaOptimizer.apply(client); ClientConfig.save(); }
                    catch (IllegalArgumentException ignored) { }
                }
                ClientConfig.get().applyHudLayout(ClientConfig.get().serverHudProfiles.get(server));
                ClientConfig.save();
            }
            CombatMetrics.onEndTick(client);
            FrameMetrics.onEndTick(client);
            VanillaOptimizer.applyAdaptiveFps(client);
            ParticleBudget.reset();
            while (openMenu.consumeClick()) {
                client.setScreen(new ConfigScreen(client.screen));
            }
            while (captureMode.consumeClick()) {
                ClientConfig.get().captureMode = !ClientConfig.get().captureMode;
                ClientConfig.save();
                if (client.player != null) {
                    client.player.displayClientMessage(net.minecraft.network.chat.Component.literal(
                            ClientConfig.get().captureMode ? "Valiand: HUD oculto" : "Valiand: HUD visible"), true);
                }
            }
        });
        HudElementRegistry.addLast(
                Identifier.fromNamespaceAndPath(MOD_ID, "performance_hud"),
                PerformanceHud::render
        );
    }
}
