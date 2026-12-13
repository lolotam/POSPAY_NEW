import type { ReactElement } from 'react'
import { screen, within } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { PrintFormattingProvider } from '@/components/print/print-formatting'
import { capturePrintContext } from '@/lib/print/print-context'
import { subMoney } from '@/lib/money'
import { ReceiptTemplate } from '@/components/print/templates/ReceiptTemplate'
import { SalesOrderTemplate } from '@/components/print/templates/SalesOrderTemplate'
import { PurchaseOrderTemplate } from '@/components/print/templates/PurchaseOrderTemplate'
import { PurchaseInvoiceTemplate } from '@/components/print/templates/PurchaseInvoiceTemplate'
import { StockTransferTemplate } from '@/components/print/templates/StockTransferTemplate'
import { EstimateTemplate } from '@/components/print/templates/EstimateTemplate'
import { WorkOrderTemplate } from '@/components/print/templates/WorkOrderTemplate'
import { DEFAULT_PRINT_SETTINGS } from '@/lib/print/types'

const SALE = {
  saleNo: 'SAL-9001',
  status: 'completed',
  createdAt: '2026-12-01T09:30:00.000Z',
  subtotal: '10.000',
  taxAmount: '1.000',
  discountAmount: '0.500',
  total: '10.500',
  paidAmount: '20.000',
  changeAmount: '9.500',
  notes: 'Customer note',
  customer: { name: 'Al Maha Trading', phone: '+96560001234', email: 'orders@almaha.test' },
  items: [
    {
      id: 'i1',
      quantity: 2,
      unitPrice: '5.000',
      totalPrice: '10.000',
      discount: '0.500',
      item: { name: 'Engine oil 5W30', sku: 'OIL-5W30' },
    },
  ],
  payments: [{ id: 'p1', method: 'cash', amount: '20.000', reference: null }],
  cashier: { name: 'Nadia' },
}

const WORK_ORDER = {
  workOrderNo: 'WO-1001',
  status: 'in_progress',
  priority: 'high',
  createdAt: '2026-12-02T08:00:00.000Z',
  scheduledDate: '2026-12-03T08:00:00.000Z',
  completedAt: null,
  notes: 'Brake noise',
  internalNotes: null,
  subtotal: '100.000',
  taxAmount: '10.000',
  total: '110.000',
  customer: { name: 'Falcon Motors', phone: '+96560009999', email: 'service@falcon.test', address: 'Hawalli' },
  vehicle: { make: 'Toyota', model: 'Hilux', year: 2021, plateNumber: '12345', color: 'White', vin: 'JTEX1234', currentMileage: 42000 },
  services: [
    {
      id: 's1',
      description: 'Brake pads',
      hours: 2,
      rate: '25.000',
      amount: '50.000',
      status: 'in_progress',
      serviceType: { name: 'Brake service' },
      technician: { name: 'Yousef' },
    },
  ],
  parts: [
    { id: 'pt1', quantity: 2, unitPrice: '25.000', totalPrice: '50.000', partName: null, item: { name: 'Brake pad set', sku: 'BP-01' } },
  ],
}

const ESTIMATE = {
  estimateNo: 'EST-2001',
  estimateType: 'insurance' as const,
  status: 'approved',
  createdAt: '2026-12-04T10:00:00.000Z',
  incidentDate: '2026-11-28T10:00:00.000Z',
  incidentDescription: 'Rear collision',
  policyNumber: 'POL-7788',
  claimNumber: 'CLM-2233',
  assessorName: 'Dana',
  insuranceRemarks: 'Approved by the assessor',
  originalSubtotal: '80.000',
  originalTaxAmount: '8.000',
  originalTotal: '88.000',
  approvedSubtotal: '70.000',
  approvedTaxAmount: '7.000',
  approvedTotal: '77.000',
  customer: { name: 'Gulf Insurance', phone: '+96560005555', email: null, address: null },
  vehicle: { make: 'Honda', model: 'Accord', year: 2019, plateNumber: '54321', color: 'Silver', vin: null },
  insuranceCompany: { name: 'Gulf Insurance Co.', shortName: 'GIC' },
  items: [
    { id: 'ei1', itemType: 'service' as const, description: 'Panel repair', hours: 3, rate: '20.000', partName: null, quantity: null, unitPrice: null, originalAmount: '60.000', approvedAmount: '50.000', status: 'approved' },
    { id: 'ei2', itemType: 'part' as const, description: null, hours: null, rate: null, partName: 'Front bumper', quantity: 1, unitPrice: '20.000', originalAmount: '20.000', approvedAmount: '20.000', status: 'approved' },
  ],
}

const SALES_ORDER = {
  orderNo: 'SO-3001',
  status: 'confirmed',
  customerName: 'Desert Shop',
  warehouseName: 'Main Warehouse',
  deliveryDate: '2026-12-10T08:00:00.000Z',
  subtotal: '40.000',
  taxAmount: '4.000',
  discountAmount: '0.000',
  total: '44.000',
  notes: null,
  createdByName: 'Omar',
  cancellationReason: null,
  createdAt: '2026-12-05T08:00:00.000Z',
  items: [
    { id: 'soi1', itemId: '1', itemName: 'Coffee beans', itemSku: 'CB-1', quantity: '2', fulfilledQuantity: '1', unitPrice: '20.000', discount: '0.000', tax: '4.000', total: '44.000' },
  ],
}

const PURCHASE_ORDER = {
  orderNo: 'PO-4001',
  status: 'submitted',
  supplierName: 'East Supply',
  warehouseName: 'Main Warehouse',
  expectedDeliveryDate: '2026-12-12T08:00:00.000Z',
  subtotal: '60.000',
  taxAmount: '6.000',
  total: '66.000',
  notes: null,
  createdByName: 'Sara',
  approvedAt: null,
  cancellationReason: null,
  createdAt: '2026-12-06T08:00:00.000Z',
  items: [
    { id: 'poi1', itemId: '1', itemName: 'Printer paper', itemSku: 'PP-A4', quantity: '3', receivedQuantity: null, unitPrice: '20.000', tax: '6.000', total: '66.000' },
  ],
}

const PURCHASE = {
  purchaseNo: 'PUR-5001',
  purchaseOrderNo: 'PO-4001',
  status: 'partially_paid',
  supplierName: 'East Supply',
  warehouseName: 'Main Warehouse',
  supplierInvoiceNo: 'SINV-88',
  supplierBillDate: '2026-12-07T08:00:00.000Z',
  paymentTerm: 'Net 30',
  subtotal: '60.000',
  taxAmount: '6.000',
  total: '66.000',
  paidAmount: '20.000',
  notes: null,
  isReturn: false,
  createdByName: 'Sara',
  cancellationReason: null,
  createdAt: '2026-12-07T09:00:00.000Z',
  items: [
    { id: 'pi1', itemId: '1', itemName: 'Printer paper', itemSku: 'PP-A4', quantity: '3', unitPrice: '20.000', tax: '6.000', total: '66.000' },
  ],
  payments: [
    { id: 'pp1', amount: '20.000', paymentMethod: 'bank_transfer', paymentReference: 'TRF-1', notes: null, paidAt: '2026-12-08T09:00:00.000Z', createdByName: 'Sara' },
  ],
}

const TRANSFER = {
  transferNo: 'ST-6001',
  status: 'completed',
  fromWarehouse: { name: 'Main Warehouse', code: 'WH-MAIN', address: 'Industrial area' },
  toWarehouse: { name: 'Branch Warehouse', code: 'WH-BR', address: 'Salmiya' },
  requestedByUser: { fullName: 'Omar' },
  approvedByUser: { fullName: 'Huda' },
  shippedByUser: { fullName: 'Khalid' },
  receivedByUser: { fullName: 'Mariam' },
  notes: null,
  cancellationReason: null,
  createdAt: '2026-12-09T08:00:00.000Z',
  approvedAt: '2026-12-09T09:00:00.000Z',
  shippedAt: '2026-12-09T10:00:00.000Z',
  receivedAt: '2026-12-09T11:00:00.000Z',
  cancelledAt: null,
  items: [
    { id: 'sti1', itemId: '1', quantity: '5', receivedQuantity: '5', notes: null, item: { name: 'Packing tape', sku: 'TAPE-1', barcode: '628100001' } },
  ],
}

describe('the seven printed documents', () => {
  describe('the receipt', () => {
    it('writes its headings, its labels and its values in English', () => {
      renderWithIntl(
        <ReceiptTemplate
          sale={SALE}
          settings={{ ...DEFAULT_PRINT_SETTINGS.receipt, paperSize: 'a4' }}
          businessName="Smart POS"
          taxId="KWT-12345"
        />,
        { locale: 'en' }
      )

      expect(screen.getByText('SALES RECEIPT')).toBeInTheDocument()
      expect(screen.getByText('SAL-9001')).toBeInTheDocument()
      expect(screen.getByText('Customer:')).toBeInTheDocument()
      expect(screen.getByText('Al Maha Trading')).toBeInTheDocument()
      expect(screen.getByText('Subtotal:')).toBeInTheDocument()
      expect(screen.getByText('Tax:')).toBeInTheDocument()
      expect(screen.getByText('Cash')).toBeInTheDocument()
      expect(screen.getByText('Engine oil 5W30')).toBeInTheDocument()
      expect(screen.getByText('Thank you for your purchase!')).toBeInTheDocument()
      expect(screen.getByText('Tax ID: KWT-12345')).toBeInTheDocument()
    })

    it('writes its headings, its labels and its values in Arabic', () => {
      renderWithIntl(
        <ReceiptTemplate
          sale={SALE}
          settings={{ ...DEFAULT_PRINT_SETTINGS.receipt, paperSize: 'a4' }}
          businessName="Smart POS"
          taxId="KWT-12345"
        />,
        { locale: 'ar' }
      )

      expect(screen.getByText('إيصال بيع')).toBeInTheDocument()
      expect(screen.getByText('SAL-9001')).toBeInTheDocument()
      expect(screen.getByText('العميل:')).toBeInTheDocument()
      expect(screen.getByText('Al Maha Trading')).toBeInTheDocument()
      expect(screen.getByText('المجموع قبل الضريبة:')).toBeInTheDocument()
      expect(screen.getByText('الضريبة:')).toBeInTheDocument()
      expect(screen.getByText('نقدًا')).toBeInTheDocument()
      expect(screen.getByText('Engine oil 5W30')).toBeInTheDocument()
      expect(screen.getByText('شكرًا لتعاملكم معنا!')).toBeInTheDocument()
      expect(screen.getByText('الرقم الضريبي: KWT-12345')).toBeInTheDocument()
    })

    it('writes the narrow receipt in the language of the document', () => {
      renderWithIntl(
        <ReceiptTemplate
          sale={SALE}
          settings={{ ...DEFAULT_PRINT_SETTINGS.receipt, paperSize: 'thermal_80mm' }}
          businessName="Smart POS"
        />,
        { locale: 'ar' }
      )

      expect(screen.getByText('الإيصال:')).toBeInTheDocument()
      expect(screen.getByText('الكاشير:')).toBeInTheDocument()
      expect(screen.getByText('الدفع:')).toBeInTheDocument()
      expect(screen.getByText('SAL-9001')).toBeInTheDocument()
    })
  })

  describe('the work order', () => {
    it('writes its headings, its labels and its values in English', () => {
      renderWithIntl(
        <WorkOrderTemplate
          workOrder={WORK_ORDER}
          settings={DEFAULT_PRINT_SETTINGS.work_order}
          businessName="Smart POS"
        />,
        { locale: 'en' }
      )

      expect(screen.getByText('WORK ORDER')).toBeInTheDocument()
      expect(screen.getByText('WO-1001')).toBeInTheDocument()
      expect(screen.getByText('Status: In Progress')).toBeInTheDocument()
      expect(screen.getByText('Priority: High')).toBeInTheDocument()
      expect(screen.getByText('Customer')).toBeInTheDocument()
      expect(screen.getByText('Falcon Motors')).toBeInTheDocument()
      expect(screen.getByText('Vehicle')).toBeInTheDocument()
      expect(screen.getByText('12345', { selector: 'bdi' }).parentElement).toHaveTextContent('Plate: 12345')
      expect(screen.getByText('VIN: JTEX1234')).toBeInTheDocument()
      expect(screen.getByText('Technician')).toBeInTheDocument()
      expect(screen.getByText('Yousef')).toBeInTheDocument()
      expect(screen.getByText('Customer Signature')).toBeInTheDocument()
      expect(screen.getByText('Thank you for your business!')).toBeInTheDocument()
    })

    it('writes its headings, its labels and its values in Arabic', () => {
      renderWithIntl(
        <WorkOrderTemplate
          workOrder={WORK_ORDER}
          settings={DEFAULT_PRINT_SETTINGS.work_order}
          businessName="Smart POS"
        />,
        { locale: 'ar' }
      )

      expect(screen.getByText('أمر عمل')).toBeInTheDocument()
      expect(screen.getByText('WO-1001')).toBeInTheDocument()
      expect(screen.getByText('الحالة: قيد التنفيذ')).toBeInTheDocument()
      expect(screen.getByText('الأولوية: مرتفعة')).toBeInTheDocument()
      expect(screen.getByText('العميل')).toBeInTheDocument()
      expect(screen.getByText('Falcon Motors')).toBeInTheDocument()
      expect(screen.getByText('المركبة')).toBeInTheDocument()
      expect(screen.getByText('12345', { selector: 'bdi' }).parentElement).toHaveTextContent('اللوحة: 12345')
      expect(screen.getByText('رقم الهيكل: JTEX1234')).toBeInTheDocument()
      expect(screen.getByText('الفني')).toBeInTheDocument()
      expect(screen.getByText('Yousef')).toBeInTheDocument()
      expect(screen.getByText('توقيع العميل')).toBeInTheDocument()
      expect(screen.getByText('شكرًا لتعاملكم معنا!')).toBeInTheDocument()
    })

    it('writes the fallback of a missing customer in the language of the document', () => {
      const withoutCustomer = { ...WORK_ORDER, customer: null, vehicle: null }
      const { unmount } = renderWithIntl(
        <WorkOrderTemplate
          workOrder={withoutCustomer}
          settings={DEFAULT_PRINT_SETTINGS.work_order}
          businessName="Smart POS"
        />,
        { locale: 'en' }
      )
      expect(screen.getByText('No customer assigned')).toBeInTheDocument()
      expect(screen.getByText('No vehicle assigned')).toBeInTheDocument()
      unmount()

      renderWithIntl(
        <WorkOrderTemplate
          workOrder={withoutCustomer}
          settings={DEFAULT_PRINT_SETTINGS.work_order}
          businessName="Smart POS"
        />,
        { locale: 'ar' }
      )
      expect(screen.getByText('لا يوجد عميل محدد')).toBeInTheDocument()
      expect(screen.getByText('لا توجد مركبة محددة')).toBeInTheDocument()
    })
  })

  describe('the estimate', () => {
    it('writes its headings, its labels and its values in English', () => {
      renderWithIntl(
        <EstimateTemplate
          estimate={ESTIMATE}
          settings={DEFAULT_PRINT_SETTINGS.estimate}
          businessName="Smart POS"
        />,
        { locale: 'en' }
      )

      expect(screen.getByText('INSURANCE ESTIMATE')).toBeInTheDocument()
      expect(screen.getByText('EST-2001')).toBeInTheDocument()
      expect(screen.getByText('Insurance Details')).toBeInTheDocument()
      expect(screen.getByText('Policy No:')).toBeInTheDocument()
      expect(screen.getByText('POL-7788')).toBeInTheDocument()
      expect(screen.getByText('Claim No:')).toBeInTheDocument()
      expect(screen.getByText('CLM-2233')).toBeInTheDocument()
      expect(screen.getByText('Incident Details')).toBeInTheDocument()
      expect(screen.getByText('Approved Subtotal:')).toBeInTheDocument()
      expect(screen.getByText('Approved Total:')).toBeInTheDocument()
      expect(screen.getByText('Insurance Remarks')).toBeInTheDocument()
      expect(screen.getByText('This estimate is valid for 30 days from the date of issue.')).toBeInTheDocument()
    })

    it('writes its headings, its labels and its values in Arabic', () => {
      renderWithIntl(
        <EstimateTemplate
          estimate={ESTIMATE}
          settings={DEFAULT_PRINT_SETTINGS.estimate}
          businessName="Smart POS"
        />,
        { locale: 'ar' }
      )

      expect(screen.getByText('عرض سعر تأمين')).toBeInTheDocument()
      expect(screen.getByText('EST-2001')).toBeInTheDocument()
      expect(screen.getByText('بيانات التأمين')).toBeInTheDocument()
      expect(screen.getByText('رقم الوثيقة:')).toBeInTheDocument()
      expect(screen.getByText('POL-7788')).toBeInTheDocument()
      expect(screen.getByText('رقم المطالبة:')).toBeInTheDocument()
      expect(screen.getByText('CLM-2233')).toBeInTheDocument()
      expect(screen.getByText('تفاصيل الحادث')).toBeInTheDocument()
      expect(screen.getByText('المجموع قبل الضريبة المعتمد:')).toBeInTheDocument()
      expect(screen.getByText('الإجمالي المعتمد:')).toBeInTheDocument()
      expect(screen.getByText('ملاحظات شركة التأمين')).toBeInTheDocument()
      expect(screen.getByText('هذا العرض ساري لمدة 30 يومًا من تاريخ إصداره.')).toBeInTheDocument()
    })

    it('writes the direct estimate under its own title', () => {
      renderWithIntl(
        <EstimateTemplate
          estimate={{ ...ESTIMATE, estimateType: 'direct', insuranceCompany: null }}
          settings={DEFAULT_PRINT_SETTINGS.estimate}
          businessName="Smart POS"
        />,
        { locale: 'ar' }
      )

      expect(screen.getByText('عرض سعر')).toBeInTheDocument()
    })
  })

  describe('the sales order', () => {
    it('writes its headings, its labels and its values in English', () => {
      renderWithIntl(
        <SalesOrderTemplate
          salesOrder={SALES_ORDER}
          settings={DEFAULT_PRINT_SETTINGS.sales_order}
          businessName="Smart POS"
        />,
        { locale: 'en' }
      )

      expect(screen.getByText('SALES ORDER')).toBeInTheDocument()
      expect(screen.getByText('SO-3001')).toBeInTheDocument()
      expect(screen.getByText('Status: Confirmed')).toBeInTheDocument()
      expect(screen.getByText('Warehouse')).toBeInTheDocument()
      expect(screen.getByText('Main Warehouse')).toBeInTheDocument()
      expect(screen.getByText('Order Items')).toBeInTheDocument()
      expect(screen.getByText('Coffee beans')).toBeInTheDocument()
      expect(screen.getByText('Customer Acknowledgment')).toBeInTheDocument()
      expect(screen.getByText('This is a computer-generated document.')).toBeInTheDocument()
    })

    it('writes its headings, its labels and its values in Arabic', () => {
      renderWithIntl(
        <SalesOrderTemplate
          salesOrder={SALES_ORDER}
          settings={DEFAULT_PRINT_SETTINGS.sales_order}
          businessName="Smart POS"
        />,
        { locale: 'ar' }
      )

      expect(screen.getByText('أمر بيع')).toBeInTheDocument()
      expect(screen.getByText('SO-3001')).toBeInTheDocument()
      expect(screen.getByText('الحالة: مؤكد')).toBeInTheDocument()
      expect(screen.getByText('المستودع')).toBeInTheDocument()
      expect(screen.getByText('Main Warehouse')).toBeInTheDocument()
      expect(screen.getByText('أصناف الطلب')).toBeInTheDocument()
      expect(screen.getByText('Coffee beans')).toBeInTheDocument()
      expect(screen.getByText('إقرار العميل')).toBeInTheDocument()
      expect(screen.getByText('هذه مستند صادر إلكترونيًا.')).toBeInTheDocument()
    })
  })

  describe('the purchase order', () => {
    it('writes its headings, its labels and its values in English', () => {
      renderWithIntl(
        <PurchaseOrderTemplate
          purchaseOrder={PURCHASE_ORDER}
          settings={DEFAULT_PRINT_SETTINGS.purchase_order}
          businessName="Smart POS"
        />,
        { locale: 'en' }
      )

      expect(screen.getByText('PURCHASE ORDER')).toBeInTheDocument()
      expect(screen.getByText('PO-4001')).toBeInTheDocument()
      expect(screen.getByText('Status: Submitted')).toBeInTheDocument()
      expect(screen.getByText('Supplier')).toBeInTheDocument()
      expect(screen.getByText('East Supply')).toBeInTheDocument()
      expect(screen.getByText('Deliver To')).toBeInTheDocument()
      expect(screen.getByText('Supplier Acknowledgment')).toBeInTheDocument()
      expect(screen.getByText('Please deliver items as per specifications above.')).toBeInTheDocument()
    })

    it('writes its headings, its labels and its values in Arabic', () => {
      renderWithIntl(
        <PurchaseOrderTemplate
          purchaseOrder={PURCHASE_ORDER}
          settings={DEFAULT_PRINT_SETTINGS.purchase_order}
          businessName="Smart POS"
        />,
        { locale: 'ar' }
      )

      expect(screen.getByText('أمر شراء')).toBeInTheDocument()
      expect(screen.getByText('PO-4001')).toBeInTheDocument()
      expect(screen.getByText('الحالة: مُرسل')).toBeInTheDocument()
      expect(screen.getByText('المورّد')).toBeInTheDocument()
      expect(screen.getByText('East Supply')).toBeInTheDocument()
      expect(screen.getByText('التسليم إلى')).toBeInTheDocument()
      expect(screen.getByText('إقرار المورّد')).toBeInTheDocument()
      expect(screen.getByText('يرجى تسليم الأصناف وفق المواصفات أعلاه.')).toBeInTheDocument()
    })
  })

  describe('the purchase invoice', () => {
    it('writes its headings, its labels and its values in English', () => {
      renderWithIntl(
        <PurchaseInvoiceTemplate
          purchase={PURCHASE}
          settings={DEFAULT_PRINT_SETTINGS.purchase_invoice}
          businessName="Smart POS"
        />,
        { locale: 'en' }
      )

      expect(screen.getByText('PURCHASE INVOICE')).toBeInTheDocument()
      expect(screen.getByText('PUR-5001')).toBeInTheDocument()
      expect(screen.getByText('Status: Partially Paid')).toBeInTheDocument()
      expect(screen.getByText('PO: PO-4001')).toBeInTheDocument()
      expect(screen.getByText('Payment Term: Net 30')).toBeInTheDocument()
      expect(screen.getByText('Balance Due:')).toBeInTheDocument()
      expect(screen.getByText('Payment History')).toBeInTheDocument()
      expect(screen.getByText('Bank Transfer')).toBeInTheDocument()
      expect(screen.getByText('Verified By')).toBeInTheDocument()
      expect(screen.getByText('For any discrepancies, please contact accounts department.')).toBeInTheDocument()
    })

    it('writes its headings, its labels and its values in Arabic', () => {
      renderWithIntl(
        <PurchaseInvoiceTemplate
          purchase={PURCHASE}
          settings={DEFAULT_PRINT_SETTINGS.purchase_invoice}
          businessName="Smart POS"
        />,
        { locale: 'ar' }
      )

      expect(screen.getByText('فاتورة شراء')).toBeInTheDocument()
      expect(screen.getByText('PUR-5001')).toBeInTheDocument()
      expect(screen.getByText('الحالة: مدفوع جزئيًا')).toBeInTheDocument()
      expect(screen.getByText('أمر الشراء: PO-4001')).toBeInTheDocument()
      expect(screen.getByText('شروط السداد: Net 30')).toBeInTheDocument()
      expect(screen.getByText('المبلغ المستحق:')).toBeInTheDocument()
      expect(screen.getByText('سجل الدفعات')).toBeInTheDocument()
      expect(screen.getByText('تحويل بنكي')).toBeInTheDocument()
      expect(screen.getByText('تحقق بواسطة')).toBeInTheDocument()
      expect(screen.getByText('في حال وجود أي اختلاف يرجى التواصل مع إدارة الحسابات.')).toBeInTheDocument()
    })

    it('writes the return under its own title', () => {
      renderWithIntl(
        <PurchaseInvoiceTemplate
          purchase={{ ...PURCHASE, isReturn: true }}
          settings={DEFAULT_PRINT_SETTINGS.purchase_invoice}
          businessName="Smart POS"
        />,
        { locale: 'en' }
      )

      expect(screen.getByText('PURCHASE RETURN')).toBeInTheDocument()
    })
  })

  describe('the stock transfer', () => {
    it('writes its headings, its labels and its values in English', () => {
      renderWithIntl(
        <StockTransferTemplate
          transfer={TRANSFER}
          settings={DEFAULT_PRINT_SETTINGS.stock_transfer}
          businessName="Smart POS"
        />,
        { locale: 'en' }
      )

      expect(screen.getByText('STOCK TRANSFER')).toBeInTheDocument()
      expect(screen.getByText('ST-6001')).toBeInTheDocument()
      expect(screen.getByText('Status: Completed')).toBeInTheDocument()
      expect(screen.getByText('From Warehouse')).toBeInTheDocument()
      expect(screen.getByText('To Warehouse')).toBeInTheDocument()
      expect(screen.getByText('Code: WH-MAIN')).toBeInTheDocument()
      expect(screen.getByText('Transfer Items')).toBeInTheDocument()
      expect(screen.getByText('Barcode')).toBeInTheDocument()
      expect(screen.getByText('628100001')).toBeInTheDocument()
      expect(screen.getByText('Requested By')).toBeInTheDocument()
      expect(screen.getByText('Shipped By')).toBeInTheDocument()
      expect(screen.getByText('Please verify quantities upon receipt and report any discrepancies immediately.')).toBeInTheDocument()
    })

    it('writes its headings, its labels and its values in Arabic', () => {
      renderWithIntl(
        <StockTransferTemplate
          transfer={TRANSFER}
          settings={DEFAULT_PRINT_SETTINGS.stock_transfer}
          businessName="Smart POS"
        />,
        { locale: 'ar' }
      )

      expect(screen.getByText('تحويل مخزون')).toBeInTheDocument()
      expect(screen.getByText('ST-6001')).toBeInTheDocument()
      expect(screen.getByText('الحالة: مكتمل')).toBeInTheDocument()
      expect(screen.getByText('من مستودع')).toBeInTheDocument()
      expect(screen.getByText('إلى مستودع')).toBeInTheDocument()
      expect(screen.getByText('الرمز: WH-MAIN')).toBeInTheDocument()
      expect(screen.getByText('أصناف التحويل')).toBeInTheDocument()
      expect(screen.getByText('الباركود')).toBeInTheDocument()
      expect(screen.getByText('628100001')).toBeInTheDocument()
      expect(screen.getByText('طلب بواسطة')).toBeInTheDocument()
      expect(screen.getByText('شحن بواسطة')).toBeInTheDocument()
      expect(screen.getByText('يرجى التحقق من الكميات عند الاستلام والإبلاغ عن أي اختلاف فورًا.')).toBeInTheDocument()
    })
  })

  describe('the direction of the documents', () => {
    it('writes an Arabic document from right to left and an English one from left to right', () => {
      const { container, unmount } = renderWithIntl(
        <WorkOrderTemplate
          workOrder={WORK_ORDER}
          settings={DEFAULT_PRINT_SETTINGS.work_order}
          businessName="Smart POS"
        />,
        { locale: 'ar' }
      )
      const arabic = container.querySelector('.print-content')
      expect(arabic?.getAttribute('dir')).toBe('rtl')
      expect(arabic?.getAttribute('lang')).toBe('ar')
      unmount()

      const english = renderWithIntl(
        <WorkOrderTemplate
          workOrder={WORK_ORDER}
          settings={DEFAULT_PRINT_SETTINGS.work_order}
          businessName="Smart POS"
        />,
        { locale: 'en' }
      )
      const latin = english.container.querySelector('.print-content')
      expect(latin?.getAttribute('dir')).toBe('ltr')
      expect(latin?.getAttribute('lang')).toBe('en')
    })

    it('keeps a status the product does not name as it is', () => {
      renderWithIntl(
        <WorkOrderTemplate
          workOrder={{ ...WORK_ORDER, status: 'awaiting_inspection' }}
          settings={DEFAULT_PRINT_SETTINGS.work_order}
          businessName="Smart POS"
        />,
        { locale: 'ar' }
      )

      expect(screen.getByText('الحالة: awaiting_inspection')).toBeInTheDocument()
    })
  })
})

/**
 * The captured context of the printed documents (station 2.7, part 2.7h).
 *
 * The context is captured when the print begins: the language, the date
 * pattern of the tenant, its clock, its zone and its currency. The templates
 * read the captured context, not the settings of the screen of the moment.
 */
const EN_CONTEXT = capturePrintContext({
  locale: 'en',
  dateFormat: 'DD.MM.YYYY',
  timeFormat: '24h',
  tenantTimeZone: 'Asia/Kuwait',
  currency: 'KWD',
  referenceTime: new Date('2026-12-12T00:00:00.000Z'),
})

const AR_CONTEXT = capturePrintContext({
  locale: 'ar',
  dateFormat: 'DD.MM.YYYY',
  timeFormat: '24h',
  tenantTimeZone: 'Asia/Kuwait',
  currency: 'KWD',
  referenceTime: new Date('2026-12-12T00:00:00.000Z'),
})

/** A document rendered inside a captured context. */
function renderDocument(ui: ReactElement, locale: 'en' | 'ar' = 'en') {
  const context = locale === 'ar' ? AR_CONTEXT : EN_CONTEXT

  return renderWithIntl(
    <PrintFormattingProvider value={context}>{ui}</PrintFormattingProvider>,
    { locale }
  )
}

describe('the captured context of the seven printed documents (station 2.7h)', () => {
  it('prints the branch day on both documents and trims work order part quantities', () => {
    const createdAt = '2026-12-12T20:30:00Z'
    const context = capturePrintContext({
      locale: 'en', dateFormat: 'DD.MM.YYYY', timeFormat: '24h',
      tenantTimeZone: 'Asia/Kuwait', branchTimeZone: 'Asia/Dubai', currency: 'KWD',
    })
    renderWithIntl(
      <PrintFormattingProvider value={context}>
        <WorkOrderTemplate workOrder={{
          ...WORK_ORDER, createdAt, parts: [
            { ...WORK_ORDER.parts[0], quantity: '0.500' },
            { ...WORK_ORDER.parts[0], id: 'part-2', quantity: '2.000' },
          ],
        }} settings={DEFAULT_PRINT_SETTINGS.work_order} businessName="Smart POS" />
        <EstimateTemplate estimate={{ ...ESTIMATE, createdAt, incidentDate: '2026-12-12' }}
          settings={DEFAULT_PRINT_SETTINGS.estimate} businessName="Smart POS" />
      </PrintFormattingProvider>,
    )

    expect(screen.getByText('13.12.2026 00:30')).toBeInTheDocument()
    expect(screen.getByText('Date: 13.12.2026')).toBeInTheDocument()
    expect(screen.getByText('12.12.2026')).toBeInTheDocument()
    const partRows = screen.getAllByRole('row', { name: /Brake pad set/ })
    expect(within(partRows[0]).getByRole('cell', { name: '0.5' })).toBeInTheDocument()
    expect(within(partRows[1]).getByRole('cell', { name: '2' })).toBeInTheDocument()
  })

  it('writes the date of the receipt in the pattern and in the clock of the tenant', () => {
    renderDocument(
      <ReceiptTemplate
        sale={SALE}
        settings={{ ...DEFAULT_PRINT_SETTINGS.receipt, paperSize: 'a4' }}
        businessName="Smart POS"
      />
    )

    // 2026-12-01T09:30:00Z in Asia/Kuwait is 01.12.2026 12:30.
    expect(screen.getByText(/01\.12\.2026 12:30/)).toBeInTheDocument()
  })

  it('writes the date of the receipt in Arabic with the Latin digits of the product', () => {
    renderDocument(
      <ReceiptTemplate
        sale={SALE}
        settings={{ ...DEFAULT_PRINT_SETTINGS.receipt, paperSize: 'a4' }}
        businessName="Smart POS"
      />,
      'ar'
    )

    expect(screen.getByText(/01\.12\.2026 12:30/)).toBeInTheDocument()
    expect(screen.queryByText(/[٠-٩]/)).not.toBeInTheDocument()
  })

  it('writes the dates of the other six documents in the pattern and in the clock of the tenant', () => {
    const { unmount } = renderDocument(
      <WorkOrderTemplate
        workOrder={WORK_ORDER}
        settings={DEFAULT_PRINT_SETTINGS.work_order}
        businessName="Smart POS"
      />
    )
    expect(screen.getByText(/02\.12\.2026 11:00/)).toBeInTheDocument()
    expect(screen.getByText(/03\.12\.2026/)).toBeInTheDocument()
    unmount()

    const estimate = renderDocument(
      <EstimateTemplate
        estimate={ESTIMATE}
        settings={DEFAULT_PRINT_SETTINGS.estimate}
        businessName="Smart POS"
      />
    )
    expect(screen.getByText(/04\.12\.2026/)).toBeInTheDocument()
    estimate.unmount()

    const salesOrder = renderDocument(
      <SalesOrderTemplate
        salesOrder={SALES_ORDER}
        settings={DEFAULT_PRINT_SETTINGS.sales_order}
        businessName="Smart POS"
      />
    )
    expect(screen.getByText(/05\.12\.2026 11:00/)).toBeInTheDocument()
    expect(screen.getByText(/10\.12\.2026/)).toBeInTheDocument()
    salesOrder.unmount()

    const purchaseOrder = renderDocument(
      <PurchaseOrderTemplate
        purchaseOrder={PURCHASE_ORDER}
        settings={DEFAULT_PRINT_SETTINGS.purchase_order}
        businessName="Smart POS"
      />
    )
    expect(screen.getByText(/06\.12\.2026 11:00/)).toBeInTheDocument()
    expect(screen.getByText(/12\.12\.2026/)).toBeInTheDocument()
    purchaseOrder.unmount()

    const purchase = renderDocument(
      <PurchaseInvoiceTemplate
        purchase={PURCHASE}
        settings={DEFAULT_PRINT_SETTINGS.purchase_invoice}
        businessName="Smart POS"
      />
    )
    expect(screen.getByText(/07\.12\.2026 12:00/)).toBeInTheDocument()
    expect(screen.getAllByText(/^07\.12\.2026$/).length).toBeGreaterThan(0)
    purchase.unmount()

    renderDocument(
      <StockTransferTemplate
        transfer={TRANSFER}
        settings={DEFAULT_PRINT_SETTINGS.stock_transfer}
        businessName="Smart POS"
      />
    )
    expect(screen.getByText(/09\.12\.2026 11:00/)).toBeInTheDocument()
  })

  it('groups the amounts of the documents with the grouping of the language', () => {
    const wide = {
      ...SALE,
      items: [
        {
          ...SALE.items[0],
          unitPrice: '99999999999.999',
          totalPrice: '99999999999.999',
        },
      ],
    }

    renderDocument(
      <ReceiptTemplate
        sale={wide}
        settings={{ ...DEFAULT_PRINT_SETTINGS.receipt, paperSize: 'thermal_80mm' }}
        businessName="Smart POS"
      />
    )

    expect(screen.getAllByText(/99,999,999,999\.999/).length).toBeGreaterThan(0)
  })

  it('keeps the identifiers of the documents as they are', () => {
    renderDocument(
      <PurchaseInvoiceTemplate
        purchase={PURCHASE}
        settings={DEFAULT_PRINT_SETTINGS.purchase_invoice}
        businessName="Smart POS"
      />
    )

    expect(screen.getByText('PUR-5001')).toBeInTheDocument()
    expect(screen.getByText(/PO-4001/)).toBeInTheDocument()
    expect(screen.getByText('SINV-88')).toBeInTheDocument()
    expect(screen.getByText(/Net 30/)).toBeInTheDocument()
  })

  it('marks a real discrepancy of a stock transfer and not a difference of a hundredth', () => {
    const transfer = {
      ...TRANSFER,
      items: [
        {
          id: 'sti1',
          itemId: '1',
          quantity: '0.3',
          receivedQuantity: '0.29',
          notes: null,
          item: { name: 'Packing tape', sku: 'TAPE-1', barcode: '628100001' },
        },
      ],
    }

    const first = renderDocument(
      <StockTransferTemplate
        transfer={transfer}
        settings={DEFAULT_PRINT_SETTINGS.stock_transfer}
        businessName="Smart POS"
      />
    )

    // The difference is exactly 0.01: it is not a discrepancy. The float of a
    // browser reads it as 0.010000000000000009 and calls it one.
    expect(first.container.querySelector('tbody tr')?.className).not.toContain(
      'bg-yellow-50'
    )
    first.unmount()

    const short = {
      ...transfer,
      items: [{ ...transfer.items[0], receivedQuantity: '0.28' }],
    }

    const second = renderDocument(
      <StockTransferTemplate
        transfer={short}
        settings={DEFAULT_PRINT_SETTINGS.stock_transfer}
        businessName="Smart POS"
      />
    )

    // A difference of 0.02 is a discrepancy, and the line is marked.
    expect(second.container.querySelector('tbody tr')?.className).toContain(
      'bg-yellow-50'
    )
  })
})

/**
 * The balance of a purchase invoice (station 2.7h, task T084).
 *
 * Match the payments route's minor-unit normalization before presentation.
 */
const BALANCE_CASES: ReadonlyArray<{
  currency: string
  total: string
  paid: string
  balance: string
  display: string
}> = [
  { currency: 'KWD', total: '1234.567', paid: '0.011', balance: '1234.556', display: 'KWD 1,234.556' },
  { currency: 'BHD', total: '1234.567', paid: '0.011', balance: '1234.556', display: 'BHD 1,234.556' },
  { currency: 'OMR', total: '1234.567', paid: '0.011', balance: '1234.556', display: 'OMR 1,234.556' },
  { currency: 'SAR', total: '1234.567', paid: '0.011', balance: '1234.56', display: 'SAR 1,234.56' },
  { currency: 'AED', total: '1234.567', paid: '0.011', balance: '1234.56', display: 'AED 1,234.56' },
  { currency: 'QAR', total: '1234.567', paid: '0.011', balance: '1234.56', display: 'QAR 1,234.56' },
]

describe('the balance of the printed purchase invoice (station 2.7h)', () => {
  it.each(BALANCE_CASES)(
    'computes the balance of $currency with the money module and presents it',
    ({ currency, total, paid, balance, display }) => {
      expect(subMoney(subMoney(total, '0', currency), subMoney(paid, '0', currency), currency)).toBe(balance)

      renderDocument(
        <PurchaseInvoiceTemplate
          purchase={{ ...PURCHASE, total, paidAmount: paid }}
          settings={DEFAULT_PRINT_SETTINGS.purchase_invoice}
          businessName="Smart POS"
          currencyCode={currency}
        />
      )

      const row = screen.getByText('Balance Due:').parentElement
      expect(row).not.toBeNull()
      expect(within(row as HTMLElement).getByText(display)).toBeInTheDocument()
    }
  )

  it.each(['SAR', 'AED', 'QAR'])('matches the payments route rounding order in %s', (currency) => {
    renderDocument(
      <PurchaseInvoiceTemplate
        purchase={{ ...PURCHASE, total: '1234.565', paidAmount: '0.002' }}
        settings={DEFAULT_PRINT_SETTINGS.purchase_invoice}
        businessName="Smart POS"
        currencyCode={currency}
      />
    )

    const row = screen.getByText('Balance Due:').parentElement
    expect(row).not.toBeNull()
    expect(within(row as HTMLElement).getByText(`${currency} 1,234.57`)).toBeInTheDocument()
  })
})

it('isolates signed plate numbers beside Arabic labels in both documents', () => {
  const plateNumber = '-ABC-123'
  renderWithIntl(<>
    <WorkOrderTemplate workOrder={{ ...WORK_ORDER, vehicle: { ...WORK_ORDER.vehicle, plateNumber } }}
      settings={DEFAULT_PRINT_SETTINGS.work_order} businessName="Smart POS" />
    <EstimateTemplate estimate={{ ...ESTIMATE, vehicle: { ...ESTIMATE.vehicle, plateNumber } }}
      settings={DEFAULT_PRINT_SETTINGS.estimate} businessName="Smart POS" />
  </>, { locale: 'ar' })

  const plates = screen.getAllByText(plateNumber, { selector: 'bdi' })
  expect(plates).toHaveLength(2)
  for (const plate of plates) expect(plate.closest('[dir="rtl"]')).not.toBeNull()
})

