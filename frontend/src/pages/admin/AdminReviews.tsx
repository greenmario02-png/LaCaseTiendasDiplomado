import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Container,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Paper,
  Rating,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TablePagination,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { api, getErrorMessage } from '../../services/api';

interface Row {
  id: number;
  rating: number;
  comment: string | null;
  createdAt: string;
  user: { id: number; firstName: string; lastName: string; email: string } | null;
  seller: { id: number; storeName: string | null } | null;
  product: { id: number; name: string } | null;
}

const LIMIT = 20;

/**
 * Moderación global de reseñas (super admin): editar una reseña inapropiada o eliminarla.
 * Backend ya existente: GET/PUT/DELETE /admin/reviews.
 */
export default function AdminReviews() {
  const { t } = useTranslation();
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<Row | null>(null);
  const [editRating, setEditRating] = useState<number | null>(0);
  const [editComment, setEditComment] = useState('');
  const [deleting, setDeleting] = useState<Row | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    setError('');
    api
      .get('/admin/reviews', { params: { page: page + 1, limit: LIMIT, search: search || undefined } })
      .then((r) => {
        setRows(r.data.data);
        setTotal(r.data.meta.total);
      })
      .catch((e) => setError(getErrorMessage(e)))
      .finally(() => setLoading(false));
  }, [page, search]);

  useEffect(() => {
    void load();
  }, [load]);

  const openEdit = (row: Row) => {
    setEditing(row);
    setEditRating(row.rating);
    setEditComment(row.comment ?? '');
  };

  const confirmEdit = async () => {
    if (!editing) return;
    setBusy(true);
    try {
      await api.put(`/admin/reviews/${editing.id}`, { rating: editRating ?? editing.rating, comment: editComment.trim() });
      toast.success(t('admin.reviews.updated', { defaultValue: 'Reseña actualizada.' }));
      setEditing(null);
      load();
    } catch (e) {
      toast.error(getErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    setBusy(true);
    try {
      await api.delete(`/admin/reviews/${deleting.id}`);
      toast.success(t('admin.reviews.deleted', { defaultValue: 'Reseña eliminada.' }));
      setDeleting(null);
      load();
    } catch (e) {
      toast.error(getErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Container maxWidth="lg" sx={{ py: { xs: 2, md: 0 } }}>
      <Typography variant="h5" component="h1" sx={{ fontWeight: 800 }}>
        {t('admin.reviews.title', { defaultValue: 'Reseñas' })}
      </Typography>
      <Typography variant="body2" sx={{ color: 'text.secondary', mb: 2 }}>
        {t('admin.reviews.subtitle', { defaultValue: 'Moderación global de reseñas de compradores a vendedores.' })}
      </Typography>

      <Stack direction="row" sx={{ gap: 1.5, flexWrap: 'wrap', alignItems: 'center', mb: 2 }}>
        <TextField
          size="small"
          label={t('admin.reviews.search', { defaultValue: 'Buscar por comentario, usuario o tienda' })}
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(0);
          }}
          sx={{ minWidth: 280 }}
        />
      </Stack>

      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}

      {loading ? (
        <Box sx={{ textAlign: 'center', py: 4 }}>
          <CircularProgress />
        </Box>
      ) : rows.length === 0 ? (
        <Alert severity="info">{t('admin.reviews.empty', { defaultValue: 'No hay reseñas para este filtro.' })}</Alert>
      ) : (
        <Paper variant="outlined" sx={{ borderRadius: 2 }}>
          <TableContainer>
            <Table size="small" aria-label={t('admin.reviews.title', { defaultValue: 'Reseñas' })}>
              <TableHead>
                <TableRow>
                  <TableCell>{t('admin.reviews.colUser', { defaultValue: 'Usuario' })}</TableCell>
                  <TableCell>{t('admin.reviews.colSeller', { defaultValue: 'Tienda' })}</TableCell>
                  <TableCell>{t('admin.reviews.colProduct', { defaultValue: 'Producto' })}</TableCell>
                  <TableCell>{t('admin.reviews.colRating', { defaultValue: 'Calificación' })}</TableCell>
                  <TableCell>{t('admin.reviews.colComment', { defaultValue: 'Comentario' })}</TableCell>
                  <TableCell>{t('admin.reviews.colDate', { defaultValue: 'Fecha' })}</TableCell>
                  <TableCell align="right">{t('admin.reviews.colActions', { defaultValue: 'Acciones' })}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.id} hover>
                    <TableCell>
                      <Typography variant="body2" sx={{ fontWeight: 700 }}>
                        {r.user ? `${r.user.firstName} ${r.user.lastName}` : `#${r.id}`}
                      </Typography>
                      <Typography variant="caption" sx={{ color: 'text.secondary' }}>
                        {r.user?.email ?? ''}
                      </Typography>
                    </TableCell>
                    <TableCell>
                      {r.seller ? (
                        <Link to={`/vendedor/${r.seller.id}`} target="_blank" rel="noopener">
                          {r.seller.storeName ?? `#${r.seller.id}`}
                        </Link>
                      ) : (
                        '—'
                      )}
                    </TableCell>
                    <TableCell>
                      {r.product ? (
                        <Link to={`/producto/${r.product.id}/p`} target="_blank" rel="noopener">
                          {r.product.name}
                        </Link>
                      ) : (
                        '—'
                      )}
                    </TableCell>
                    <TableCell>
                      <Rating value={r.rating} readOnly size="small" />
                    </TableCell>
                    <TableCell sx={{ maxWidth: 280 }}>
                      <Typography variant="body2" sx={{ overflow: 'hidden', textOverflow: 'ellipsis', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>
                        {r.comment || '—'}
                      </Typography>
                    </TableCell>
                    <TableCell>{new Date(r.createdAt).toLocaleDateString('es-BO')}</TableCell>
                    <TableCell align="right">
                      <Stack direction="row" sx={{ gap: 0.5, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                        <Button size="small" variant="outlined" onClick={() => openEdit(r)}>
                          {t('admin.reviews.edit', { defaultValue: 'Editar' })}
                        </Button>
                        <Button size="small" variant="outlined" color="error" onClick={() => setDeleting(r)}>
                          {t('admin.reviews.delete', { defaultValue: 'Eliminar' })}
                        </Button>
                      </Stack>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
          <TablePagination component="div" count={total} page={page} onPageChange={(_, p) => setPage(p)} rowsPerPage={LIMIT} rowsPerPageOptions={[LIMIT]} />
        </Paper>
      )}

      <Dialog open={!!editing} onClose={() => setEditing(null)} fullWidth maxWidth="xs">
        <DialogTitle>{t('admin.reviews.editTitle', { defaultValue: 'Editar reseña' })}</DialogTitle>
        <DialogContent>
          <Stack sx={{ gap: 2, mt: 1 }}>
            <Box>
              <Typography variant="caption" sx={{ color: 'text.secondary' }}>
                {t('admin.reviews.colRating', { defaultValue: 'Calificación' })}
              </Typography>
              <Rating value={editRating} onChange={(_, v) => setEditRating(v)} />
            </Box>
            <TextField
              autoFocus
              fullWidth
              multiline
              minRows={3}
              label={t('admin.reviews.colComment', { defaultValue: 'Comentario' })}
              value={editComment}
              onChange={(e) => setEditComment(e.target.value)}
              slotProps={{ htmlInput: { maxLength: 1000 } }}
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setEditing(null)}>{t('admin.reviews.cancel', { defaultValue: 'Cancelar' })}</Button>
          <Button variant="contained" disabled={busy} onClick={confirmEdit}>
            {t('admin.reviews.save', { defaultValue: 'Guardar' })}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={!!deleting} onClose={() => setDeleting(null)} fullWidth maxWidth="xs">
        <DialogTitle>{t('admin.reviews.deleteTitle', { defaultValue: 'Eliminar reseña' })}</DialogTitle>
        <DialogContent>
          <Typography variant="body2">
            {t('admin.reviews.deleteConfirm', { defaultValue: 'Esta acción no se puede deshacer. ¿Eliminar esta reseña?' })}
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleting(null)}>{t('admin.reviews.cancel', { defaultValue: 'Cancelar' })}</Button>
          <Button variant="contained" color="error" disabled={busy} onClick={confirmDelete}>
            {t('admin.reviews.delete', { defaultValue: 'Eliminar' })}
          </Button>
        </DialogActions>
      </Dialog>
    </Container>
  );
}
