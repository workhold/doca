import { useEffect } from "react";
import { Gesture } from "react-native-gesture-handler";
import Animated, {
  runOnJS, scrollTo, useAnimatedReaction, useAnimatedRef, useAnimatedScrollHandler,
  useAnimatedStyle, useFrameCallback, useSharedValue,
} from "react-native-reanimated";
import { dropPosition, type Placement, type TreeRow } from "./library-order";

export const treeExpandWidth = 48;
export const treeBottomPadding = 24;

export function useLibraryDrag({ draggableRows, rowHeight, start, hover, end, choose, clear }: {
  draggableRows: boolean[];
  rowHeight: number;
  start: (index: number) => void;
  hover: (index: number, placement: Placement) => void;
  end: (index: number, placement: Placement) => void;
  choose: () => void;
  clear: () => void;
}) {
  const list = useAnimatedRef<Animated.FlatList<TreeRow>>();
  const eligible = useSharedValue(draggableRows);
  const size = useSharedValue({ width: 0, height: 0 });
  const scroll = useSharedValue(0);
  const finger = useSharedValue(0);
  const source = useSharedValue(-1);
  const dragging = useSharedValue(false);
  const moved = useSharedValue(false);
  useEffect(() => { eligible.value = draggableRows; }, [eligible, draggableRows]);

  const onScroll = useAnimatedScrollHandler((event) => { scroll.value = event.contentOffset.y; });
  const { setActive: setAutoScrollActive } = useFrameCallback(({ timeSincePreviousFrame }) => {
    if (!dragging.value || !moved.value || !timeSincePreviousFrame) return;
    const y = finger.value;
    const edge = 48;
    const height = size.value.height;
    const velocity = y < edge ? -Math.min(1, (edge - y) / edge)
      : y > height - edge ? Math.min(1, (y - height + edge) / edge) : 0;
    if (!velocity) return;
    const max = Math.max(0, eligible.value.length * rowHeight + treeBottomPadding - height);
    const next = Math.max(0, Math.min(max, scroll.value + velocity * timeSincePreviousFrame * 0.55));
    if (next !== scroll.value) {
      scroll.value = next;
      scrollTo(list, 0, next, false);
    }
  }, false);

  const previewStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: Math.max(0, Math.min(finger.value - 18, size.value.height - 36)) }],
  }));
  useAnimatedReaction(
    () => dragging.value ? dropPosition(finger.value + scroll.value, rowHeight) : null,
    (next, previous) => {
      if (next && (next.index !== previous?.index || next.placement !== previous?.placement)) {
        runOnJS(hover)(next.index, next.placement);
      }
    },
    [hover, rowHeight],
  );

  const gesture = Gesture.Pan().maxPointers(1).activateAfterLongPress(200)
    .onTouchesDown((event, manager) => {
      const touch = event.allTouches[0];
      const index = touch ? Math.floor((touch.y + scroll.value) / rowHeight) : -1;
      if (!touch || touch.x >= size.value.width - treeExpandWidth || !eligible.value[index]) {
        manager.fail();
        return;
      }
      source.value = index;
    })
    .onStart((event) => {
      finger.value = event.y;
      dragging.value = true;
      runOnJS(start)(source.value);
      runOnJS(setAutoScrollActive)(true);
    })
    .onUpdate((event) => {
      finger.value = event.y;
      if (Math.abs(event.translationX) > 5 || Math.abs(event.translationY) > 5) moved.value = true;
    })
    .onEnd((event, success) => {
      if (!success || event.y < 0 || event.y >= size.value.height || event.x < 0 || event.x >= size.value.width) return;
      if (!moved.value) {
        runOnJS(choose)();
        return;
      }
      const { index, placement } = dropPosition(event.y + scroll.value, rowHeight);
      runOnJS(end)(index, placement);
    })
    .onFinalize(() => {
      if (dragging.value) {
        runOnJS(setAutoScrollActive)(false);
        runOnJS(clear)();
      }
      dragging.value = false;
      moved.value = false;
      source.value = -1;
    });

  return { list, size, gesture, onScroll, previewStyle };
}
