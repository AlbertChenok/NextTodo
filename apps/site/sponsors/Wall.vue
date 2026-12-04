<!-- The thanks on the sponsor page (docs/deploy.md#赞助页): the more given, the bigger the avatar. -->
<script setup lang="ts">
import { useData } from "vitepress";
import data from "./sponsors.json";

const { lang } = useData();

const urls = import.meta.glob<string>("./avatars/*", { eager: true, query: "?url", import: "default" });
const people = data.people.map((p) => ({ ...p, url: urls[`./avatars/${p.avatar}`] }));
// A row of its own for each size, the biggest first.
const rows = [3, 2, 1].map((size) => people.filter((p) => p.size === size)).filter((row) => row.length);
</script>

<template>
  <ul v-for="row in rows" :key="row[0].size" class="wall">
    <li v-for="p in row" :key="p.avatar" :class="`size-${p.size}`" :title="p.name">
      <img :src="p.url" alt="" loading="lazy" />
      <span>{{ p.name }}</span>
    </li>
  </ul>
  <template v-if="lang.startsWith('zh')">
    <p v-if="data.unnamed" class="more">{{ people.length ? "还有" : "已有" }} {{ data.unnamed }} 位没留名字的朋友，一并谢过。</p>
    <p v-if="!people.length && !data.unnamed" class="more">第一位赞助的朋友会出现在这里。</p>
  </template>
  <template v-else>
    <p v-if="data.unnamed" class="more">{{ people.length ? "And" : "So far" }} {{ data.unnamed }} {{ data.unnamed === 1 ? "friend" : "friends" }} who left no name: thank you all.</p>
    <p v-if="!people.length && !data.unnamed" class="more">The first sponsor will appear here.</p>
  </template>
</template>

<style scoped>
.wall {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  align-items: flex-start;
  gap: 20px 8px;
  margin: 28px 0 0;
  padding: 0;
  list-style: none;
}
.wall li {
  --avatar: 48px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  width: calc(var(--avatar) + 28px);
  margin: 0;
}
.wall img {
  width: var(--avatar);
  height: var(--avatar);
  border-radius: 50%;
  object-fit: cover;
  background: var(--vp-c-bg-soft);
  box-shadow: 0 0 0 1px var(--vp-c-divider);
}
.wall span {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  line-height: 18px;
  color: var(--vp-c-text-2);
}
.wall .size-2 {
  --avatar: 64px;
}
.wall .size-2 img {
  box-shadow:
    0 0 0 2px var(--vp-c-bg),
    0 0 0 4px var(--vp-c-brand-soft),
    0 0 0 4.5px var(--vp-c-divider);
}
.wall .size-3 {
  --avatar: 84px;
}
/* A ring in the colors of the icon. */
.wall .size-3 img {
  padding: 3px;
  background: linear-gradient(135deg, #8bd6b6, #1b6b51) border-box;
  box-shadow: inset 0 0 0 3px var(--vp-c-bg);
  border: 2px solid transparent;
}
.wall .size-3 span {
  font-size: 14px;
  font-weight: 500;
  color: var(--vp-c-text-1);
}
.more {
  margin-top: 24px;
  text-align: center;
  font-size: 14px;
  color: var(--vp-c-text-2);
}
</style>
