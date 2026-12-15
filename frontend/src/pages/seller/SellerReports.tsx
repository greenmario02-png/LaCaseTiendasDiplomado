import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Box, Typography, Grid, TextField, Table, TableHead, TableRow, TableCell, TableBody, Chip, CircularProgress } from '@mui/material';
import PrintIcon from '@mui/icons-material/Print';
import {
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  Legend,
} from 'recharts';
import { PrimaryButton } from '../../components/redesign/Buttons';
import { api } from '../../services/api';
import { useMoney } from '../../hooks/useMoney';
import { useAuthStore } from '../../stores/authStore';

const STATUS_COLORS = ['#4318ff', '#6ad2ff', '#ffb800', '#00d12a', '#f857a6', '#ff5858'];

function isoDate(d: Date) {
  return d.toISOString().slice(0, 10);
}

interface ReportsData {
  range: { startDate: string; endDate: string };
  revenueByDay: { date: string; revenue: number; orders: number }[];
  totalRevenue: number;
  totalRefunds: number;
  ordersByStatus: { status: string; count: number }[];
  topProducts: { productId: number; name: string; quantitySold: number; revenue: number }[];
  stock: { id: number; name: string; stock: number; lowStock: boolean }[];
}

export default function SellerReports() {
  const { t } = useTranslation();
  const money = useMoney();
  const user = useAuthStore((s) => s.user);
  const [startDate, setStartDate] = useState(() => isoDate(new Date(Date.now() - 29 * 86400000)));
  const [endDate, setEndDate] = useState(() => isoDate(new Date()));
  const [data, setData] = useState<ReportsData | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setLoading(true);
    api
      .get('/seller/reports', { params: { startDate, endDate } })
      .then((res) => setData(res.data.data))
      .finally(() => setLoading(false));
  }, [startDate, endDate]);

  const generatedAt = new Date().toLocaleString('es-BO');
  const generatorName = `${user?.firstName ?? ''} ${user?.lastName ?? ''}`.trim();

  return (
    <Box>
      {/* Encabezado de pantalla (no se imprime) */}
      <Box sx={{ display: { xs: 'block', print: 'none' } }} className="no-print">
        <Box display="flex" justifyContent="space-between" alignItems="center" flexWrap="wrap" gap={1} mb={2}>
          <Typography variant="h5" fontWeight={800}>
            {t('seller.reports.title', { defaultValue: 'Reportes e indicadores' })}
          </Typography>
          <PrimaryButton startIcon={<PrintIcon />} onClick={() => window.print()}>
            {t('seller.reports.print', { defaultValue: 'Imprimir / Exportar a PDF' })}
          </PrimaryButton>
        </Box>
        <Box display="flex" gap={2} flexWrap="wrap" mb={3}>
          <TextField
            type="date"
            size="small"
            label={t('seller.reports.from', { defaultValue: 'Desde' })}
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            InputLabelProps={{ shrink: true }}
          />
          <TextField
            type="date"
            size="small"
            label={t('seller.reports.to', { defaultValue: 'Hasta' })}
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            InputLabelProps={{ shrink: true }}
          />
        </Box>
      </Box>

      {/* Encabezado solo de impresión */}
      <Box className="print-only" sx={{ display: 'none' }}>
        <Typography variant="h5" fontWeight={800}>
          La Case Tiendas
        </Typography>
        <Typography variant="h6">{t('seller.reports.title', { defaultValue: 'Reportes e indicadores' })}</Typography>
        <Typography variant="body2">
          {t('seller.reports.generatedBy', { defaultValue: 'Generado por' })}: {generatorName || user?.storeName || '—'}
        </Typography>
        <Typography variant="body2">
          {t('seller.reports.generatedAt', { defaultValue: 'Fecha y hora de generación' })}: {generatedAt}
        </Typography>
        <Typography variant="body2">
          {t('seller.reports.filters', { defaultValue: 'Filtros aplicados' })}: {startDate} — {endDate}
        </Typography>
        <Box sx={{ borderBottom: '1px solid #000', my: 1 }} />
      </Box>

      {loading || !data ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
          <CircularProgress />
        </Box>
      ) : (
        <>
          <Grid container spacing={2} mb={2}>
            <Grid item xs={12} sm={4}>
              <Box sx={{ border: '1px solid rgba(0,0,0,0.12)', borderRadius: 2, p: 2, textAlign: 'center' }}>
                <Typography variant="caption" color="text.secondary">
                  {t('seller.reports.totalRevenue', { defaultValue: 'Ingresos del período' })}
                </Typography>
                <Typography variant="h5" fontWeight={800}>
                  {money(data.totalRevenue)}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  {t('seller.reports.completedRefunds', {
                    amount: money(data.totalRefunds ?? 0),
                    defaultValue: 'Reembolsos completados descontados: {{amount}}',
                  })}
                </Typography>
              </Box>
            </Grid>
            <Grid item xs={12} sm={4}>
              <Box sx={{ border: '1px solid rgba(0,0,0,0.12)', borderRadius: 2, p: 2, textAlign: 'center' }}>
                <Typography variant="caption" color="text.secondary">
                  {t('seller.reports.totalOrders', { defaultValue: 'Pedidos del período' })}
                </Typography>
                <Typography variant="h5" fontWeight={800}>
                  {data.ordersByStatus.reduce((acc, o) => acc + o.count, 0)}
                </Typography>
              </Box>
            </Grid>
            <Grid item xs={12} sm={4}>
              <Box sx={{ border: '1px solid rgba(0,0,0,0.12)', borderRadius: 2, p: 2, textAlign: 'center' }}>
                <Typography variant="caption" color="text.secondary">
                  {t('seller.reports.lowStockCount', { defaultValue: 'Productos con poco stock' })}
                </Typography>
                <Typography variant="h5" fontWeight={800}>
                  {data.stock.filter((p) => p.lowStock).length}
                </Typography>
              </Box>
            </Grid>
          </Grid>

          <Grid container spacing={3} mb={3}>
            <Grid item xs={12} md={7}>
              <Box sx={{ border: '1px solid rgba(0,0,0,0.12)', borderRadius: 2, p: 2 }}>
                <Typography variant="subtitle1" fontWeight={700} mb={1}>
                  {t('seller.reports.salesByPeriod', { defaultValue: 'Ventas por periodo' })}
                </Typography>
                <ResponsiveContainer width="100%" height={240}>
                  <AreaChart data={data.revenueByDay}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="date" tick={{ fontSize: 10 }} tickFormatter={(d: string) => d.slice(5)} />
                    <YAxis tick={{ fontSize: 10 }} />
                    <Tooltip formatter={(v: any) => money(v)} />
                    <Area type="monotone" dataKey="revenue" stroke="#4318ff" fill="#4318ff33" name={t('seller.reports.revenue', { defaultValue: 'Ingresos' })} />
                  </AreaChart>
                </ResponsiveContainer>
              </Box>
            </Grid>
            <Grid item xs={12} md={5}>
              <Box sx={{ border: '1px solid rgba(0,0,0,0.12)', borderRadius: 2, p: 2, height: '100%' }}>
                <Typography variant="subtitle1" fontWeight={700} mb={1}>
                  {t('seller.reports.ordersByStatus', { defaultValue: 'Pedidos por estado' })}
                </Typography>
                <ResponsiveContainer width="100%" height={240}>
                  <PieChart>
                    <Pie data={data.ordersByStatus} dataKey="count" nameKey="status" cx="50%" cy="50%" outerRadius={80} label={(e: any) => `${e.status}: ${e.count}`}>
                      {data.ordersByStatus.map((_, i) => (
                        <Cell key={i} fill={STATUS_COLORS[i % STATUS_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                  </PieChart>
                </ResponsiveContainer>
              </Box>
            </Grid>
          </Grid>

          <Box sx={{ border: '1px solid rgba(0,0,0,0.12)', borderRadius: 2, p: 2, mb: 3 }}>
            <Typography variant="subtitle1" fontWeight={700} mb={1}>
              {t('seller.reports.topProducts', { defaultValue: 'Productos más vendidos' })}
            </Typography>
            <ResponsiveContainer width="100%" height={Math.max(200, data.topProducts.length * 36)}>
              <BarChart data={data.topProducts} layout="vertical" margin={{ left: 40 }}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis type="number" tick={{ fontSize: 10 }} />
                <YAxis type="category" dataKey="name" width={140} tick={{ fontSize: 10 }} />
                <Tooltip formatter={(v: any, name: any) => (name === 'revenue' ? money(v) : v)} />
                <Bar dataKey="quantitySold" fill="#00d12a" name={t('seller.reports.unitsSold', { defaultValue: 'Unidades vendidas' })} />
              </BarChart>
            </ResponsiveContainer>
          </Box>

          <Box sx={{ border: '1px solid rgba(0,0,0,0.12)', borderRadius: 2, p: 2 }}>
            <Typography variant="subtitle1" fontWeight={700} mb={1}>
              {t('seller.reports.stock', { defaultValue: 'Existencias' })}
            </Typography>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>{t('seller.reports.product', { defaultValue: 'Producto' })}</TableCell>
                  <TableCell align="right">{t('seller.reports.stockColumn', { defaultValue: 'Stock' })}</TableCell>
                  <TableCell align="right">{t('seller.reports.status', { defaultValue: 'Estado' })}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {data.stock.map((p) => (
                  <TableRow key={p.id}>
                    <TableCell>{p.name}</TableCell>
                    <TableCell align="right">{p.stock}</TableCell>
                    <TableCell align="right">
                      {p.lowStock ? (
                        <Chip size="small" color="warning" label={t('seller.reports.lowStock', { defaultValue: 'Poco stock' })} />
                      ) : (
                        <Chip size="small" variant="outlined" label={t('seller.reports.okStock', { defaultValue: 'Normal' })} />
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Box>

          <Box className="print-only" sx={{ display: 'none', mt: 2 }}>
            <Typography variant="body2" fontWeight={700}>
              {t('seller.reports.totalRevenue', { defaultValue: 'Ingresos del período' })}: {money(data.totalRevenue)}
            </Typography>
          </Box>
        </>
      )}

      <style>{`
        @media print {
          .no-print { display: none !important; }
          .print-only { display: block !important; }
          @page { margin: 2cm; @bottom-center { content: "Página " counter(page) " de " counter(pages); } }
        }
      `}</style>
    </Box>
  );
}
