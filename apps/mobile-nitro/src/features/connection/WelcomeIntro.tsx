import { useEffect, useRef, useState, type ReactNode } from "react";
import { Image, View, type ViewRef } from "nitro-ui-renderer";
import {
  contentOpacity,
  duration,
  layers,
  maxLoadWait,
  motion,
  splashLift,
  welcomeLayout,
} from "@lathe/client-runtime/welcome-motion";
import steel from "../../../../mobile/assets/welcome-motion/steel.jpg";
import sparks from "../../../../mobile/assets/welcome-motion/sparks.png";
import embers from "../../../../mobile/assets/welcome-motion/embers.png";
import flash from "../../../../mobile/assets/welcome-motion/flash.png";
import glint from "../../../../mobile/assets/welcome-motion/glint.png";
import lightSteel from "../../../../mobile/assets/welcome-motion/light/steel.jpg";
import lightSparks from "../../../../mobile/assets/welcome-motion/light/sparks.png";
import lightEmbers from "../../../../mobile/assets/welcome-motion/light/embers.png";
import lightGlint from "../../../../mobile/assets/welcome-motion/light/glint.png";

type Scheme = "light" | "dark";
const sources = {
  dark: { steel, sparks, embers, flash, glint },
  light: { steel: lightSteel, sparks: lightSparks, embers: lightEmbers, flash, glint: lightGlint },
};

async function loadLayers(scheme: Scheme) {
  return Promise.all(layers.map((layer) => sources[scheme][layer.name].loadImage()));
}

type Images = Awaited<ReturnType<typeof loadLayers>>;

export function WelcomeIntro({
  width,
  availableHeight,
  scheme,
  children,
}: {
  width: number;
  availableHeight: number;
  scheme: Scheme;
  children: ReactNode;
}) {
  const [images, setImages] = useState<Images | null>();
  const art = useRef<ViewRef>(null);
  const content = useRef<ViewRef>(null);
  const refs = useRef<(ViewRef | null)[]>([]);
  const start = useRef<number | undefined>(undefined);
  const { layout, unit } = welcomeLayout(width, availableHeight);
  useEffect(() => {
    let active = true;
    const timeout = setTimeout(() => finish(null), maxLoadWait);
    function finish(result: Images | null) {
      if (!active) return;
      active = false;
      clearTimeout(timeout);
      setImages(result);
    }
    void loadLayers(scheme).then(finish, () => finish(null));
    return () => {
      active = false;
      clearTimeout(timeout);
    };
  }, [scheme]);
  useEffect(() => {
    if (!images || !unit) return;
    let id = 0;
    function tick() {
      const now = performance.now();
      start.current ??= now;
      const elapsed = Math.min(now - start.current, duration);
      art.current?.setTranslation(0, (layout.height / 2) * splashLift(elapsed), 0);
      if (content.current) content.current.opacity = contentOpacity(elapsed);
      layers.forEach((layer, index) => {
        const view = refs.current[index];
        if (!view) return;
        const frame = motion(layer, elapsed);
        view.setTranslation(frame.x * unit, frame.y * unit, 0);
        view.setScale(frame.scale, frame.scale, 1);
        view.setRotation((frame.rotation * 180) / Math.PI);
        view.opacity = frame.opacity;
      });
      if (elapsed < duration) id = requestAnimationFrame(tick);
    }
    // The full-screen sheet slides in over Chats before its artwork is visible.
    const entry = setTimeout(tick, start.current === undefined ? 530 : 0);
    return () => {
      clearTimeout(entry);
      cancelAnimationFrame(id);
    };
  }, [images, layout.height, unit]);
  return (
    <>
      <View ref={art} layout={{ ...layout, overflow: "hidden" }}>
        {images === null ? (
          <Image
            image={sources[scheme].steel}
            resizeMode="contain"
            layout={{ width: "100%", height: "100%" }}
          />
        ) : null}
        {images &&
          layers.map((layer, index) => (
            <View
              key={layer.name}
              ref={(node) => {
                refs.current[index] = node;
              }}
              style={{ opacity: 0 }}
              layout={{
                position: "absolute",
                left: 0,
                top: 0,
                width: layer.width * unit,
                height: layer.height * unit,
              }}
            >
              <Image
                image={images[index]}
                resizeMode="stretch"
                layout={{ width: "100%", height: "100%" }}
              />
            </View>
          ))}
      </View>
      <View
        ref={content}
        style={{ opacity: images === null ? 1 : 0 }}
        layout={{
          width: "100%",
          maxWidth: 432,
          marginTop: 16,
          alignItems: "center",
          paddingLeft: 24,
          paddingRight: 24,
        }}
      >
        {children}
      </View>
    </>
  );
}
