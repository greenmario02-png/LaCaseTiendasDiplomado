import React, { useMemo,  useCallback, useState  } from 'react';
import { View, Text, FlatList, TouchableOpacity, StyleSheet, ActivityIndicator, Alert, Image, RefreshControl, Modal, Pressable } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import { api, getErrorMessage, resolveImageUrl } from '../services/api';
import { useAppTheme } from '../theme/ThemeContext';
import { colors as themeColors } from '../theme';
import { LoadingState, EmptyState } from '../components/redesign/States';
import { NeoButton } from '../components/redesign/NeoButton';
import { useMoney } from '../services/money';


function estado(p: any, t: (key: string) => string): { label: string; color: string } {
  if (p.isActive === false) return { label: t('mobile.sellerProducts.statusDeleted'), color: themeColors.error };
  if (!p.isApproved) return { label: t('mobile.sellerProducts.statusActivePending'), color: themeColors.warning };
  return { label: t('mobile.sellerProducts.statusApproved'), color: themeColors.success };
}

export default function SellerProductsScreen({ navigation }: any) {
  const money = useMoney(); // moneda elegida con su denominación
  const { colors } = useAppTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();

  const [products, setProducts] = useState<any[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [pendingAction, setPendingAction] = useState<{ type: 'delete' | 'reactivate'; product: any } | null>(null);

  const load = useCallback(async (p: number, append = false) => {
    try {
      const { data } = await api.get('/seller/products', { params: { page: p, limit: 20 } });
      const items = data.data ?? [];
      setProducts((prev) => (append ? [...prev, ...items] : items));
      setTotal(data.meta?.total ?? items.length);
      setPage(p);
    } catch (e) {
      Alert.alert(t('mobile.common.errorTitle'), getErrorMessage(e));
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      setLoading(true);
      load(1);
    }, [load])
  );

  const loadMore = () => {
    if (loadingMore || products.length >= total) return;
    setLoadingMore(true);
    load(page + 1, true);
  };

  const confirmAction = async () => {
    if (!pendingAction) return;
    try {
      if (pendingAction.type === 'delete') {
        await api.delete(`/seller/products/${pendingAction.product.id}`);
      } else {
        await api.post(`/seller/products/${pendingAction.product.id}/reactivate`);
      }
      setPendingAction(null);
      load(1);
    } catch (e) {
      Alert.alert(t('mobile.common.errorTitle'), getErrorMessage(e));
    }
  };

  const renderItem = ({ item }: { item: any }) => {
    const st = estado(item, t);
    const img = item.images?.find((i: any) => i.isPrimary)?.url || item.images?.[0]?.url;
    return (
      <View style={styles.card}>
        {img ? (
          <Image source={{ uri: resolveImageUrl(img) }} style={styles.thumb} resizeMode="cover" />
        ) : (
          <View style={[styles.thumb, styles.thumbEmpty]}>
            <Text style={styles.thumbEmptyText}>{t('mobile.sellerProducts.noImage')}</Text>
          </View>
        )}
        <View style={styles.body}>
          <Text style={styles.name} numberOfLines={2}>{item.name}</Text>
          <Text style={styles.sku}>{item.sku ?? t('mobile.sellerProducts.noSku')} · {item.category?.name ?? '—'}</Text>
          <View style={styles.row}>
            <Text style={styles.price}>{money(item.price)}</Text>
            <Text style={[styles.badge, { color: st.color, backgroundColor: st.color + '22' }]}>{st.label}</Text>
          </View>
          <Text style={styles.stock}>{t('mobile.sellerProducts.stockLabel', { stock: item.stock })}</Text>
          <View style={styles.actions}>
            <TouchableOpacity style={styles.miniBtn} onPress={() => navigation.navigate('SellerProductForm', { id: item.id })}>
              <Text style={styles.miniBtnText}>{t('mobile.common.edit')}</Text>
            </TouchableOpacity>
            {item.isActive === false ? (
              <TouchableOpacity style={[styles.miniBtn, { borderColor: colors.success }]} onPress={() => setPendingAction({ type: 'reactivate', product: item })}>
                <Text style={[styles.miniBtnText, { color: colors.success }]}>{t('mobile.sellerProducts.reactivateButton')}</Text>
              </TouchableOpacity>
            ) : (
              <TouchableOpacity style={[styles.miniBtn, { borderColor: colors.error }]} onPress={() => setPendingAction({ type: 'delete', product: item })}>
                <Text style={[styles.miniBtnText, { color: colors.error }]}>{t('mobile.common.delete')}</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
      </View>
    );
  };

  return (
    <View style={styles.flex}>
      <View style={styles.header}>
        <Text style={styles.title}>{t('mobile.sellerProducts.titleWithCount', { count: total })}</Text>
        <View style={styles.addWrap}>
          <NeoButton title={t('mobile.sellerProducts.newProductButton')} onPress={() => navigation.navigate('SellerProductForm')} />
        </View>
      </View>
      {loading ? (
        <LoadingState />
      ) : products.length === 0 ? (
        <EmptyState message={t('mobile.sellerProducts.emptyProducts')} />
      ) : (
        <FlatList
          data={products}
          keyExtractor={(item) => String(item.id)}
          contentContainerStyle={{ padding: 12, gap: 10, paddingBottom: 32 }}
          renderItem={renderItem}
          onEndReached={loadMore}
          onEndReachedThreshold={0.4}
          ListFooterComponent={loadingMore ? <ActivityIndicator color={colors.primary} style={{ marginVertical: 8 }} /> : null}
          refreshControl={<RefreshControl refreshing={false} onRefresh={() => load(1)} tintColor={colors.primary} />}
        />
      )}
      <Modal transparent visible={Boolean(pendingAction)} animationType="fade" onRequestClose={() => setPendingAction(null)}>
        <View style={styles.confirmOverlay}>
          <View style={styles.confirmCard}>
            <Text style={styles.confirmTitle}>
              {pendingAction?.type === 'delete'
                ? t('mobile.sellerProducts.deleteConfirmTitle')
                : t('mobile.sellerProducts.reactivateConfirmTitle')}
            </Text>
            <Text style={styles.confirmMessage}>
              {pendingAction?.type === 'delete'
                ? t('mobile.sellerProducts.deleteConfirmMessage', { name: pendingAction.product.name })
                : t('mobile.sellerProducts.reactivateConfirmMessage', { name: pendingAction?.product.name })}
            </Text>
            {pendingAction?.type === 'delete' && (
              <Text style={styles.confirmNote}>{t('mobile.sellerProducts.deleteConfirmHistory')}</Text>
            )}
            <View style={styles.confirmActions}>
              <Pressable style={styles.confirmCancel} onPress={() => setPendingAction(null)}>
                <Text style={styles.confirmCancelText}>{t('mobile.common.cancel')}</Text>
              </Pressable>
              <Pressable
                style={[styles.confirmButton, pendingAction?.type === 'delete' ? styles.confirmDelete : styles.confirmReactivate]}
                onPress={confirmAction}
              >
                <Text style={styles.confirmButtonText}>
                  {pendingAction?.type === 'delete' ? t('mobile.common.delete') : t('mobile.sellerProducts.reactivateButton')}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const makeStyles = (colors: any) =>
  StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.background },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 12 },
  title: { fontSize: 18, fontWeight: '800', color: colors.text },
  addWrap: { minWidth: 150 },
  card: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.06,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  thumb: { width: 96, height: 96, backgroundColor: '#eee' },
  thumbEmpty: { alignItems: 'center', justifyContent: 'center' },
  thumbEmptyText: { color: colors.textSecondary, fontSize: 11 },
  body: { flex: 1, padding: 10 },
  name: { fontSize: 14, fontWeight: '700', color: colors.text },
  sku: { fontSize: 11, color: colors.textSecondary, marginTop: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 6 },
  price: { fontSize: 15, fontWeight: '800', color: colors.price },
  badge: { fontSize: 10, fontWeight: '700', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6, overflow: 'hidden' },
  stock: { fontSize: 11, color: colors.textSecondary, marginTop: 4 },
  actions: { flexDirection: 'row', gap: 8, marginTop: 8 },
  miniBtn: { borderWidth: 1, borderColor: colors.primary, borderRadius: 6, paddingHorizontal: 10, paddingVertical: 4 },
  miniBtnText: { color: colors.primary, fontSize: 12, fontWeight: '700' },
  confirmOverlay: { flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.6)', justifyContent: 'center', padding: 24 },
  confirmCard: { backgroundColor: colors.surface, borderRadius: 18, padding: 20, borderWidth: 1, borderColor: colors.border },
  confirmTitle: { color: colors.text, fontSize: 18, fontWeight: '800', marginBottom: 10 },
  confirmMessage: { color: colors.text, fontSize: 14, lineHeight: 20 },
  confirmNote: { color: colors.textSecondary, fontSize: 12, lineHeight: 18, marginTop: 12 },
  confirmActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 20 },
  confirmCancel: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: 8, borderWidth: 1, borderColor: colors.border },
  confirmCancelText: { color: colors.text, fontWeight: '700' },
  confirmButton: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: 8 },
  confirmDelete: { backgroundColor: colors.error },
  confirmReactivate: { backgroundColor: colors.success },
  confirmButtonText: { color: '#fff', fontWeight: '800' },
});
