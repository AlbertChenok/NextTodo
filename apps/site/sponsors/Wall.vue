<!-- The thanks on the sponsor page (docs/deploy.md#赞助页): what each said, the more given, the bigger. -->
<script setup lang="ts">
import { computed } from "vue";
import { useData } from "vitepress";
import data from "./sponsors.json";

const { lang } = useData();
const zh = computed(() => lang.value.startsWith("zh"));

const urls = import.meta.glob<string>("./avatars/*", { eager: true, query: "?url", import: "default" });
const said = data.said.map((s) => ({ ...s, url: urls[`./avatars/${s.avatar}`] }));
/** Taken in turn, so that no two bubbles side by side are alike; see-through, to tint light and dark pages alike. */
const TINTS = ["18 161 80", "232 166 0", "59 130 246", "236 72 153", "139 92 246", "20 184 166"].map((c) => `rgb(${c} / 0.14)`);
</script>

<template>
  <p v-if="data.gifts" class="count">
    <template v-if="zh">收到 <b>{{ data.friends }}</b> 位朋友的 <b>{{ data.gifts }}</b> 份心意。</template>
    <template v-else><b>{{ data.gifts }}</b> {{ data.gifts === 1 ? "gift" : "gifts" }} from <b>{{ data.friends }}</b> {{ data.friends === 1 ? "friend" : "friends" }}.</template>
  </p>
  <ul v-if="said.length" class="wall">
    <li v-for="(s, i) in said" :key="i" :class="`size-${s.size}`" :style="{ '--tint': TINTS[i % TINTS.length] }">
      <img :src="s.url" :alt="zh ? '赞助者头像' : 'Sponsor avatar'" loading="lazy" />
      <span v-if="s.note">{{ s.note }}</span>
    </li>
  </ul>
  <template v-if="zh">
    <p v-if="data.unnamed" class="more">
      {{ said.length ? `还有 ${data.unnamed} 位不具名的朋友，一并谢过。` : data.unnamed === 1 ? "这位朋友没有留名，在这里谢过。" : "大家都没有留名，在这里一并谢过。" }}
    </p>
    <p v-if="!data.gifts" class="more">第一位赞助的朋友会出现在这里。</p>
  </template>
  <template v-else>
    <p v-if="data.unnamed" class="more">
      {{ said.length ? `And ${data.unnamed} anonymous ${data.unnamed === 1 ? "friend" : "friends"}: thank you all.` : data.unnamed === 1 ? "They left no name: thank you." : "None of them left a name: thank you all." }}
    </p>
    <p v-if="!data.gifts" class="more">The first sponsor will appear here.</p>
  </template>
</template>

<style scoped>
.count {
  color: var(--vp-c-text-2);
}
.count b {
  font-weight: 600;
  color: var(--vp-c-brand-1);
}
.wall {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 14px 10px;
  margin: 28px 0 0;
  padding: 0;
  list-style: none;
}
/* The avatar, and beside it what they wrote, as a bubble pointing at it. */
.wall li {
  --avatar: 32px;
  display: flex;
  align-items: flex-end;
  gap: 8px;
  max-width: 100%;
  margin: 0;
}
.wall img {
  flex: none;
  width: var(--avatar);
  height: var(--avatar);
  border-radius: 50%;
  object-fit: cover;
  background: var(--vp-c-bg-soft);
  box-shadow: 0 0 0 1px var(--vp-c-divider);
}
.wall span {
  padding: 7px 13px;
  border-radius: 16px 16px 16px 5px;
  background: var(--tint);
  font-size: 14px;
  line-height: 1.45;
  color: var(--vp-c-text-1);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.wall .size-2,
.wall .size-3 {
  --avatar: 40px;
}
/* A ring in the colors of the icon. */
.wall .size-2 img,
.wall .size-3 img {
  padding: 2px;
  background: linear-gradient(135deg, #8bd6b6, #1b6b51) border-box;
  box-shadow: inset 0 0 0 2px var(--vp-c-bg);
  border: 2px solid transparent;
}
.wall .size-2 span,
.wall .size-3 span {
  padding: 8px 15px;
  background: var(--vp-c-brand-3);
  font-size: 15px;
  font-weight: 500;
  color: #fff;
}
.wall .size-3 {
  --avatar: 48px;
}
.wall .size-3 span {
  padding: 10px 17px;
  border-radius: 20px 20px 20px 6px;
  background: linear-gradient(135deg, #2a8a66, #14563f);
  font-size: 16px;
  box-shadow: 0 4px 14px -6px rgba(27, 107, 81, 0.7);
}
.more {
  margin-top: 28px;
  text-align: center;
  font-size: 14px;
  color: var(--vp-c-text-2);
}
</style>
