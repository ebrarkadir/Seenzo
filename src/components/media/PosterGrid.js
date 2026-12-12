import { FlatList, useWindowDimensions, View } from 'react-native';

import { useSystemBottomPadding } from '../../layout/systemInsets';
import { spacing } from '../../theme';
import { posterSize } from './PosterTile';

export default function PosterGrid({
  data,
  keyExtractor,
  renderItem,
  ListHeaderComponent,
  ListFooterComponent,
  ListEmptyComponent,
  contentBottom = spacing.lg,
  /**
   * Stack/modals draw edge-to-edge — add system inset under contentBottom.
   * Tab scenes already clear the system bar via the tab bar; leave false there.
   */
  clearSystemInset = false,
  onEndReached,
  /** Optional override for column/row gap (recommendation See All uses ~15). */
  gap = null,
}) {
  const { width } = useWindowDimensions();
  const size = posterSize(width, Number.isFinite(gap) ? { gap } : undefined);
  const rowGap = size.gap;
  const systemPad = useSystemBottomPadding(0);
  const bottomPad = contentBottom + (clearSystemInset ? systemPad : 0);

  return (
    <FlatList
      data={data}
      keyExtractor={keyExtractor}
      numColumns={2}
      columnWrapperStyle={data.length ? { gap: rowGap, paddingHorizontal: spacing.md, marginBottom: rowGap } : undefined}
      contentContainerStyle={{ paddingTop: spacing.sm, paddingBottom: bottomPad, flexGrow: 1 }}
      ListHeaderComponent={ListHeaderComponent}
      ListFooterComponent={ListFooterComponent}
      ListEmptyComponent={ListEmptyComponent}
      onEndReached={onEndReached}
      onEndReachedThreshold={0.4}
      renderItem={({ item }) => <View style={{ width: size.width }}>{renderItem(item, size)}</View>}
    />
  );
}
