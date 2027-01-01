import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { ScrollView } from "@getpaseo/plugin/client/ui";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import {
  readMemory,
  type MemoryItem,
  type MemoryRequest,
} from "../shared/memory.ts";
import { PAGE_SIZE } from "../shared/wire.ts";

type Colors = PluginTheme["colors"];
type Scope = MemoryRequest["scope"];
const scopes: Scope[] = ["active", "recorded", "visible"];
const title = (text: string) => text[0].toUpperCase() + text.slice(1);

function displayTime(timestamp: string) {
  const now = new Date();
  const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map((part) => String(part).padStart(2, "0"))
    .join("-");
  return timestamp.replace(`${today} `, "Today, ");
}

function Button({
  colors,
  label,
  text = label,
  selected,
  onPress,
}: {
  colors: Colors;
  label: string;
  text?: string;
  selected?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        (selected || pressed) && { backgroundColor: colors.surface2 },
      ]}
    >
      <Text
        style={{
          color: colors.foreground,
          fontSize: 13,
          fontWeight: selected ? "600" : "400",
        }}
      >
        {text}
      </Text>
    </Pressable>
  );
}

function metadata(item: MemoryItem) {
  const description =
    "timestamp" in item
      ? `${item.dropped ? "Dropped · " : ""}${title(item.relevance)} · ${displayTime(item.timestamp)}`
      : `${item.supportCount} supporting observation${item.supportCount === 1 ? "" : "s"}`;
  return `${description} · ~${item.tokenCount} tokens`;
}

function MemoryDetail({
  colors,
  request,
  item,
  onBack,
}: {
  colors: Colors;
  request: MemoryRequest;
  item: MemoryItem;
  onBack: () => void;
}) {
  const read = useRpc(readMemory);
  const more = useInfiniteQuery({
    queryKey: ["om.memory.detail", request, item.id],
    enabled: item.clipped,
    initialPageParam: item.content.length,
    queryFn: async ({ pageParam }) => {
      const result = await read({
        ...request,
        detail: { id: item.id, offset: pageParam },
      });
      if (
        result.kind !== "ready" ||
        result.sessionId !== request.sessionId ||
        result.revision !== request.revision ||
        result.items[0]?.id !== item.id
      )
        throw new Error("Memory unavailable");
      return result.items[0];
    },
    getNextPageParam: (last, _pages, offset) =>
      last.clipped ? offset + last.content.length : undefined,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const text =
    item.content +
    (more.data?.pages.map((chunk) => chunk.content).join("") ?? "");
  const muted = { color: colors.foregroundMuted, fontSize: 12 };
  return (
    <>
      <View style={styles.row}>
        <Button
          colors={colors}
          label={`Back to ${request.collection}`}
          text="‹ Back"
          onPress={onBack}
        />
        <Text
          style={[
            styles.heading,
            { color: colors.foreground, textAlign: "left" },
          ]}
        >
          {request.collection === "observations" ? "Observation" : "Reflection"}
        </Text>
      </View>
      <Text style={muted}>{metadata(item)}</Text>
      <ScrollView style={styles.detail}>
        <Text
          selectable
          style={{ color: colors.foreground, fontSize: 15, lineHeight: 22 }}
        >
          {text}
        </Text>
        {more.isFetching ? (
          <Text style={muted}>Loading more…</Text>
        ) : more.isError ? (
          <>
            <Text style={muted}>Couldn’t load the rest of this entry.</Text>
            <Button
              colors={colors}
              label="Retry"
              onPress={() => void more.fetchNextPage()}
            />
          </>
        ) : (
          more.hasNextPage && (
            <Button
              colors={colors}
              label="Read more"
              onPress={() => void more.fetchNextPage()}
            />
          )
        )}
      </ScrollView>
    </>
  );
}

export function MemoryBrowser({
  colors,
  target,
  onBack,
}: {
  colors: Colors;
  target: Omit<MemoryRequest, "scope" | "page" | "detail">;
  onBack: () => void;
}) {
  const { collection } = target;
  const [scope, setScope] = useState<Scope>(
    collection === "observations" ? "active" : "recorded",
  );
  const [page, setPage] = useState(0);
  const [selectedId, select] = useState<string | null>(null);
  const read = useRpc(readMemory);
  const request = { ...target, scope, page };
  const query = useQuery({
    queryKey: ["om.memory", request],
    queryFn: () => read(request),
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const result = query.data;
  const data =
    !query.isError &&
    result?.kind === "ready" &&
    result.sessionId === target.sessionId &&
    result.revision === target.revision
      ? result
      : null;
  const muted = { color: colors.foregroundMuted, fontSize: 12 };
  const start = page * PAGE_SIZE;
  const selected = data?.items.find((item) => item.id === selectedId);
  return (
    <>
      {selected && (
        <MemoryDetail
          colors={colors}
          request={request}
          item={selected}
          onBack={() => select(null)}
        />
      )}
      {/* Preserve the list's scroll position while reading an entry. */}
      <View style={selected ? styles.hidden : styles.browser}>
        <View style={styles.row}>
          <Button
            colors={colors}
            label="Back to status"
            text="‹ Status"
            onPress={onBack}
          />
          <Text style={[styles.heading, { color: colors.foreground }]}>
            {title(collection)}
          </Text>
          <Button
            colors={colors}
            label="Refresh memory"
            text="↻"
            onPress={() => void query.refetch()}
          />
        </View>
        <View style={styles.row}>
          {scopes.map((value) =>
            value === "active" && collection === "reflections" ? null : (
              <Button
                key={value}
                colors={colors}
                label={title(value)}
                selected={value === scope}
                onPress={() => {
                  setPage(0);
                  setScope(value);
                }}
              />
            ),
          )}
        </View>
        <Text style={muted}>
          {scope === "visible"
            ? "Included in the last OM compaction."
            : scope === "active"
              ? "Recorded observations that haven’t been dropped."
              : collection === "observations"
                ? "All recorded observations, including dropped ones."
                : "All reflections recorded on this branch."}
        </Text>
        <ScrollView key={`${scope}:${page}`} style={styles.list}>
          {!data ? (
            <Text accessibilityLiveRegion="polite" style={muted}>
              {query.isFetching
                ? "Reading memory…"
                : "Memory unavailable. Check the Pi companion and refresh."}
            </Text>
          ) : !data.items.length ? (
            <Text style={muted}>
              {page ? "No older entries." : `No ${scope} ${collection}.`}
            </Text>
          ) : (
            data.items.map((item) => (
              <Pressable
                key={item.id}
                accessibilityRole="button"
                accessibilityLabel={`Read ${collection === "observations" ? "observation" : "reflection"}: ${item.content.slice(0, 80)}`}
                onPress={() => select(item.id)}
                style={({ pressed }) => [
                  styles.item,
                  { borderColor: colors.border },
                  pressed && { backgroundColor: colors.surface2 },
                ]}
              >
                <View style={styles.preview}>
                  <Text style={muted}>{metadata(item)}</Text>
                  <Text
                    numberOfLines={2}
                    style={{
                      color: colors.foreground,
                      fontSize: 14,
                      lineHeight: 20,
                    }}
                  >
                    {item.content}
                  </Text>
                </View>
                <Text style={{ color: colors.foregroundMuted, fontSize: 18 }}>
                  ›
                </Text>
              </Pressable>
            ))
          )}
        </ScrollView>
        <View style={styles.row}>
          {page > 0 && (
            <Button
              colors={colors}
              label="Newer"
              text="‹ Newer"
              onPress={() => setPage(page - 1)}
            />
          )}
          <Text style={[muted, styles.range]}>
            {data &&
              data.items.length > 0 &&
              `${start + 1}–${start + data.items.length} of ${data.total}`}
          </Text>
          {data && start + PAGE_SIZE < data.total && (
            <Button
              colors={colors}
              label="Older"
              text="Older ›"
              onPress={() => setPage(page + 1)}
            />
          )}
        </View>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  browser: { gap: 8 },
  hidden: { display: "none" },
  preview: { flex: 1, gap: 4 },
  detail: { maxHeight: 290, minHeight: 48 },
  row: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 4 },
  heading: { flex: 1, fontSize: 16, fontWeight: "600", textAlign: "center" },
  button: { borderRadius: 6, paddingHorizontal: 9, paddingVertical: 8 },
  list: { maxHeight: 240, minHeight: 48 },
  item: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  range: { flex: 1, textAlign: "center" },
});
