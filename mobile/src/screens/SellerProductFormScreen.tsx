import React, { useMemo,  useEffect, useState  } from 'react';
import { View, Text, ScrollView, TouchableOpacity, StyleSheet, ActivityIndicator, Alert, Modal, Pressable } from 'react-native';
import { useTranslation } from 'react-i18next';
import { api, getErrorMessage, resolveImageUrl } from '../services/api';
import { uploadImage } from '../services/upload';
import ImagePickerButton from '../components/ImagePickerButton';
import { useAppTheme } from '../theme/ThemeContext';
import { NeoInput } from '../components/redesign/NeoInput';
import { NeoButton } from '../components/redesign/NeoButton';
import { LoadingState } from '../components/redesign/States';

export default function SellerProductFormScreen({ navigation, route }: any) {
  const { t } = useTranslation();
  const { colors } = useAppTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const editingId = route.params?.id ?? null;
  const [categories, setCategories] = useState<any[]>([]);
  const [form, setForm] = useState({
    name: '',
    categoryId: '',
    condition: 'NEW',
    price: '',
    originalPrice: '',
    stock: '0',
    sku: '',
    description: '',
    warrantyInfo: '',
  });
  const [imageUrl, setImageUrl] = useState('');
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmSaveOpen, setConfirmSaveOpen] = useState(false);
  const [loading, setLoading] = useState(Boolean(editingId));

  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));

  useEffect(() => {
    api
      .get('/products/categories')
      .then(({ data }) => setCategories(data.data ?? []))
      .catch(() => {});
    if (editingId) {
      api
        .get(`/products/${editingId}`)
        .then(({ data }) => {
          const p = data.data;
          setForm({
            name: p.name,
            categoryId: String(p.categoryId ?? ''),
            condition: p.condition,
            price: String(p.price ?? ''),
            originalPrice: p.originalPrice ? String(p.originalPrice) : '',
            stock: String(p.stock ?? 0),
            sku: p.sku ?? '',
            description: p.description ?? '',
            warrantyInfo: p.warrantyInfo ?? '',
          });
          const img = p.images?.find((i: any) => i.isPrimary)?.url || p.images?.[0]?.url;
          if (img) setImageUrl(img);
        })
        .catch((e) => Alert.alert(t('mobile.common.error'), getErrorMessage(e)))
        .finally(() => setLoading(false));
    }
  }, [editingId]);

  const onPickedImage = async (uri: string) => {
    setUploading(true);
    try {
      const url = await uploadImage(uri, '/seller/upload');
      setImageUrl(url);
    } catch (e) {
      Alert.alert(t('mobile.common.error'), getErrorMessage(e));
    } finally {
      setUploading(false);
    }
  };

  const performSave = async () => {
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        name: form.name.trim(),
        categoryId: Number(form.categoryId),
        condition: form.condition,
        price: Number(form.price),
        originalPrice: form.originalPrice.trim() ? Number(form.originalPrice) : undefined,
        stock: Number(form.stock) || 0,
        sku: form.sku.trim() || undefined,
        description: form.description.trim() || undefined,
        warrantyInfo: form.warrantyInfo.trim() || undefined,
      };
      if (imageUrl) payload.images = [{ url: imageUrl, isPrimary: true }];

      if (editingId) {
        await api.put(`/seller/products/${editingId}`, payload);
        Alert.alert(t('mobile.common.doneTitle'), t('mobile.sellerProductForm.updateSuccessMessage'));
      } else {
        await api.post('/seller/products', payload);
        Alert.alert(t('mobile.common.doneTitle'), t('mobile.sellerProductForm.createSuccessMessage'));
      }
      navigation.goBack();
    } catch (e) {
      Alert.alert(t('mobile.common.error'), getErrorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const save = () => {
    if (!form.name.trim()) return Alert.alert(t('mobile.common.missingInfoTitle'), t('mobile.sellerProductForm.nameRequiredMessage'));
    if (!form.categoryId) return Alert.alert(t('mobile.common.missingInfoTitle'), t('mobile.sellerProductForm.categoryRequiredMessage'));
    if (!form.price.trim() || Number(form.price) <= 0) return Alert.alert(t('mobile.common.missingInfoTitle'), t('mobile.sellerProductForm.priceInvalidMessage'));
    if (editingId) {
      setConfirmSaveOpen(true);
      return;
    }
    void performSave();
  };

  if (loading) {
    return <LoadingState />;
  }

  return (
    <>
    <ScrollView style={styles.flex} contentContainerStyle={styles.content}>
      <Text style={styles.title}>{editingId ? t('mobile.sellerProductForm.titleEdit') : t('mobile.sellerProductForm.titleNew')}</Text>

      <Text style={styles.label}>{t('mobile.sellerProductForm.photoLabel')}</Text>
      <ImagePickerButton label={t('mobile.sellerProductForm.changePhotoLabel')} currentUri={imageUrl} onPicked={onPickedImage} square uploading={uploading} />

      <Text style={styles.label}>{t('mobile.sellerProductForm.nameLabel')}</Text>
      <NeoInput style={styles.input} value={form.name} onChangeText={(v) => set('name', v)} placeholder={t('mobile.sellerProductForm.namePlaceholder')} />

      <Text style={styles.label}>{t('mobile.sellerProductForm.categoryLabel')}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 4 }}>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {categories.map((c) => {
            const active = String(c.id) === form.categoryId;
            return (
              <TouchableOpacity
                key={c.id}
                style={[styles.chip, active && styles.chipActive]}
                onPress={() => set('categoryId', String(c.id))}
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]}>{c.name}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </ScrollView>
      {!form.categoryId && <Text style={styles.hint}>{t('mobile.sellerProductForm.categoryHint')}</Text>}

      <Text style={styles.label}>{t('mobile.sellerProductForm.conditionLabel')}</Text>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {['NEW', 'USED', 'REFURBISHED'].map((c) => {
          const active = form.condition === c;
          return (
            <TouchableOpacity key={c} style={[styles.chip, active && styles.chipActive]} onPress={() => set('condition', c)}>
              <Text style={[styles.chipText, active && styles.chipTextActive]}>
                {c === 'NEW' ? t('mobile.sellerProductForm.conditionNew') : c === 'USED' ? t('mobile.sellerProductForm.conditionUsed') : t('mobile.sellerProductForm.conditionRefurbished')}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      <View style={styles.row}>
        <View style={styles.col}>
          <Text style={styles.label}>{t('mobile.sellerProductForm.priceLabel')}</Text>
          <NeoInput style={styles.input} value={form.price} onChangeText={(v) => set('price', v)} keyboardType="numeric" placeholder="0" />
        </View>
        <View style={styles.col}>
          <Text style={styles.label}>{t('mobile.sellerProductForm.originalPriceLabel')}</Text>
          <NeoInput style={styles.input} value={form.originalPrice} onChangeText={(v) => set('originalPrice', v)} keyboardType="numeric" placeholder="0" />
        </View>
      </View>

      <View style={styles.row}>
        <View style={styles.col}>
          <Text style={styles.label}>{t('mobile.sellerProductForm.stockLabel')}</Text>
          <NeoInput style={styles.input} value={form.stock} onChangeText={(v) => set('stock', v)} keyboardType="numeric" placeholder="0" />
        </View>
        <View style={styles.col}>
          <Text style={styles.label}>{t('mobile.sellerProductForm.skuLabel')}</Text>
          <NeoInput style={styles.input} value={form.sku} onChangeText={(v) => set('sku', v)} placeholder={t('mobile.sellerProductForm.skuPlaceholder')} />
        </View>
      </View>

      <Text style={styles.label}>{t('mobile.sellerProductForm.descriptionLabel')}</Text>
      <NeoInput
        style={styles.textarea}
        value={form.description}
        onChangeText={(v) => set('description', v)}
        placeholder={t('mobile.sellerProductForm.descriptionPlaceholder')}
        multiline
      />

      <Text style={styles.label}>{t('mobile.sellerProductForm.warrantyLabel')}</Text>
      <NeoInput style={styles.input} value={form.warrantyInfo} onChangeText={(v) => set('warrantyInfo', v)} placeholder={t('mobile.sellerProductForm.warrantyPlaceholder')} />

      <NeoButton title={editingId ? t('mobile.sellerProductForm.saveChangesButton') : t('mobile.sellerProductForm.createButton')} onPress={save} disabled={saving} style={styles.save} />
      <NeoButton title={t('mobile.common.cancel')} variant="ghost" onPress={() => navigation.goBack()} />
    </ScrollView>
    <Modal transparent visible={confirmSaveOpen} animationType="fade" onRequestClose={() => !saving && setConfirmSaveOpen(false)}>
      <View style={styles.confirmOverlay}>
        <View style={styles.confirmCard}>
          <Text style={styles.confirmTitle}>{t('mobile.sellerProductForm.confirmUpdateTitle')}</Text>
          <Text style={styles.confirmMessage}>{t('mobile.sellerProductForm.confirmUpdateMessage', { name: form.name })}</Text>
          <Text style={styles.confirmNote}>{t('mobile.sellerProductForm.confirmUpdateHistory')}</Text>
          <View style={styles.confirmActions}>
            <Pressable style={styles.confirmCancel} disabled={saving} onPress={() => setConfirmSaveOpen(false)}>
              <Text style={styles.confirmCancelText}>{t('mobile.common.cancel')}</Text>
            </Pressable>
            <Pressable
              style={[styles.confirmButton, saving && { opacity: 0.6 }]}
              disabled={saving}
              onPress={() => {
                setConfirmSaveOpen(false);
                void performSave();
              }}
            >
              <Text style={styles.confirmButtonText}>{t('mobile.sellerProductForm.saveChangesButton')}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
    </>
  );
}

const makeStyles = (colors: any) =>
  StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.background },
  content: { padding: 16, paddingBottom: 48 },
  title: { fontSize: 22, fontWeight: '800', color: colors.text },
  label: { fontSize: 12, fontWeight: '600', color: colors.textSecondary, marginTop: 12, marginBottom: 4 },
  hint: { fontSize: 11, color: colors.warning, marginTop: 2 },
  input: {},
  textarea: { minHeight: 84, textAlignVertical: 'top' },
  row: { flexDirection: 'row', gap: 10 },
  col: { flex: 1 },
  chip: { borderWidth: 1, borderColor: colors.border, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 6, backgroundColor: colors.surface },
  chipActive: { borderColor: colors.primary, backgroundColor: colors.primary },
  chipText: { fontSize: 12, color: colors.text },
  chipTextActive: { color: '#fff', fontWeight: '700' },
  save: { marginTop: 24 },
  confirmOverlay: { flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.6)', justifyContent: 'center', padding: 24 },
  confirmCard: { backgroundColor: colors.surface, borderRadius: 18, padding: 20, borderWidth: 1, borderColor: colors.border },
  confirmTitle: { color: colors.text, fontSize: 18, fontWeight: '800', marginBottom: 10 },
  confirmMessage: { color: colors.text, fontSize: 14, lineHeight: 20 },
  confirmNote: { color: colors.textSecondary, fontSize: 12, lineHeight: 18, marginTop: 12 },
  confirmActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 20 },
  confirmCancel: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: 8, borderWidth: 1, borderColor: colors.border },
  confirmCancelText: { color: colors.text, fontWeight: '700' },
  confirmButton: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: 8, backgroundColor: colors.primary },
  confirmButtonText: { color: '#fff', fontWeight: '800' },
});
