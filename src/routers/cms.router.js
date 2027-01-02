import express from 'express'
import * as cmsController from '../controllers/cms.controller.js'
import { authorize } from '../middleware/auth.middleware.js'
import { parseMediaUpload } from '../middleware/mediaUpload.middleware.js'
import { limiter } from '../middleware/rateLimit.middleware.js'
import { validateRequest } from '../middleware/validate.middleware.js'
import {
  listCmsPagesSchema,
  getCmsPageSchema,
  createCmsPageSchema,
  updateCmsPageSchema,
  archiveCmsPageSchema,
  listCmsHeroesSchema,
  getCmsHeroSchema,
  createCmsHeroSchema,
  updateCmsHeroSchema,
  archiveCmsHeroSchema,
  listCmsGalleryItemsSchema,
  getCmsGalleryItemSchema,
  createCmsGalleryItemSchema,
  updateCmsGalleryItemSchema,
  archiveCmsGalleryItemSchema,
  listCmsNoticesSchema,
  getCmsNoticeSchema,
  createCmsNoticeSchema,
  updateCmsNoticeSchema,
  archiveCmsNoticeSchema,
  listCmsEventsSchema,
  getCmsEventSchema,
  createCmsEventSchema,
  updateCmsEventSchema,
  archiveCmsEventSchema,
  listCmsFaqsSchema,
  getCmsFaqSchema,
  createCmsFaqSchema,
  updateCmsFaqSchema,
  archiveCmsFaqSchema,
  listCmsSettingsSchema,
  getCmsSettingSchema,
  createCmsSettingSchema,
  updateCmsSettingSchema,
  archiveCmsSettingSchema,
  listPublicGallerySchema,
  listPublicNoticesSchema,
  listPublicEventsSchema,
  listPublicFaqsSchema,
  listPublicSettingsSchema,
  readPublicHomeSchema,
  readPublicPageSchema,
  uploadMediaSchema,
  listMediaSchema,
  mediaCatalogSchema,
  restoreResourceSchema,
  archiveMediaSchema,
  submitEnquirySchema,
  recoverEnquirySchema,
  listEnquiriesSchema,
  listAuditLogsSchema,
  readAdminDashboardSchema,
} from '../validators/cms.validator.js'

export const cmsRouter = express.Router()

cmsRouter.get(
  '/admin/cms/pages',
  authorize('admin'),
  validateRequest(listCmsPagesSchema),
  cmsController.listCmsPages,
)

cmsRouter.get(
  '/admin/cms/pages/:id',
  authorize('admin'),
  validateRequest(getCmsPageSchema),
  cmsController.getCmsPage,
)

cmsRouter.post(
  '/admin/cms/pages',
  authorize('admin'),
  validateRequest(createCmsPageSchema),
  cmsController.createCmsPage,
)

cmsRouter.patch(
  '/admin/cms/pages/:id',
  authorize('admin'),
  validateRequest(updateCmsPageSchema),
  cmsController.updateCmsPage,
)

cmsRouter.delete(
  '/admin/cms/pages/:id',
  authorize('admin'),
  validateRequest(archiveCmsPageSchema),
  cmsController.archiveCmsPage,
)

cmsRouter.post(
  '/admin/cms/pages/:id/restore',
  authorize('admin'),
  validateRequest(restoreResourceSchema),
  cmsController.restoreCmsPage,
)

cmsRouter.get(
  '/admin/cms/heroes',
  authorize('admin'),
  validateRequest(listCmsHeroesSchema),
  cmsController.listCmsHeroes,
)

cmsRouter.get(
  '/admin/cms/heroes/:id',
  authorize('admin'),
  validateRequest(getCmsHeroSchema),
  cmsController.getCmsHero,
)

cmsRouter.post(
  '/admin/cms/heroes',
  authorize('admin'),
  validateRequest(createCmsHeroSchema),
  cmsController.createCmsHero,
)

cmsRouter.patch(
  '/admin/cms/heroes/:id',
  authorize('admin'),
  validateRequest(updateCmsHeroSchema),
  cmsController.updateCmsHero,
)

cmsRouter.delete(
  '/admin/cms/heroes/:id',
  authorize('admin'),
  validateRequest(archiveCmsHeroSchema),
  cmsController.archiveCmsHero,
)

cmsRouter.post(
  '/admin/cms/heroes/:id/restore',
  authorize('admin'),
  validateRequest(restoreResourceSchema),
  cmsController.restoreCmsHero,
)

cmsRouter.get(
  '/admin/cms/gallery',
  authorize('admin'),
  validateRequest(listCmsGalleryItemsSchema),
  cmsController.listCmsGalleryItems,
)

cmsRouter.get(
  '/admin/cms/gallery/:id',
  authorize('admin'),
  validateRequest(getCmsGalleryItemSchema),
  cmsController.getCmsGalleryItem,
)

cmsRouter.post(
  '/admin/cms/gallery',
  authorize('admin'),
  validateRequest(createCmsGalleryItemSchema),
  cmsController.createCmsGalleryItem,
)

cmsRouter.patch(
  '/admin/cms/gallery/:id',
  authorize('admin'),
  validateRequest(updateCmsGalleryItemSchema),
  cmsController.updateCmsGalleryItem,
)

cmsRouter.delete(
  '/admin/cms/gallery/:id',
  authorize('admin'),
  validateRequest(archiveCmsGalleryItemSchema),
  cmsController.archiveCmsGalleryItem,
)

cmsRouter.post(
  '/admin/cms/gallery/:id/restore',
  authorize('admin'),
  validateRequest(restoreResourceSchema),
  cmsController.restoreCmsGalleryItem,
)

cmsRouter.get(
  '/admin/cms/notices',
  authorize('admin'),
  validateRequest(listCmsNoticesSchema),
  cmsController.listCmsNotices,
)

cmsRouter.get(
  '/admin/cms/notices/:id',
  authorize('admin'),
  validateRequest(getCmsNoticeSchema),
  cmsController.getCmsNotice,
)

cmsRouter.post(
  '/admin/cms/notices',
  authorize('admin'),
  validateRequest(createCmsNoticeSchema),
  cmsController.createCmsNotice,
)

cmsRouter.patch(
  '/admin/cms/notices/:id',
  authorize('admin'),
  validateRequest(updateCmsNoticeSchema),
  cmsController.updateCmsNotice,
)

cmsRouter.delete(
  '/admin/cms/notices/:id',
  authorize('admin'),
  validateRequest(archiveCmsNoticeSchema),
  cmsController.archiveCmsNotice,
)

cmsRouter.post(
  '/admin/cms/notices/:id/restore',
  authorize('admin'),
  validateRequest(restoreResourceSchema),
  cmsController.restoreCmsNotice,
)

cmsRouter.get(
  '/admin/cms/events',
  authorize('admin'),
  validateRequest(listCmsEventsSchema),
  cmsController.listCmsEvents,
)

cmsRouter.get(
  '/admin/cms/events/:id',
  authorize('admin'),
  validateRequest(getCmsEventSchema),
  cmsController.getCmsEvent,
)

cmsRouter.post(
  '/admin/cms/events',
  authorize('admin'),
  validateRequest(createCmsEventSchema),
  cmsController.createCmsEvent,
)

cmsRouter.patch(
  '/admin/cms/events/:id',
  authorize('admin'),
  validateRequest(updateCmsEventSchema),
  cmsController.updateCmsEvent,
)

cmsRouter.delete(
  '/admin/cms/events/:id',
  authorize('admin'),
  validateRequest(archiveCmsEventSchema),
  cmsController.archiveCmsEvent,
)

cmsRouter.post(
  '/admin/cms/events/:id/restore',
  authorize('admin'),
  validateRequest(restoreResourceSchema),
  cmsController.restoreCmsEvent,
)

cmsRouter.get(
  '/admin/cms/faqs',
  authorize('admin'),
  validateRequest(listCmsFaqsSchema),
  cmsController.listCmsFaqs,
)

cmsRouter.get(
  '/admin/cms/faqs/:id',
  authorize('admin'),
  validateRequest(getCmsFaqSchema),
  cmsController.getCmsFaq,
)

cmsRouter.post(
  '/admin/cms/faqs',
  authorize('admin'),
  validateRequest(createCmsFaqSchema),
  cmsController.createCmsFaq,
)

cmsRouter.patch(
  '/admin/cms/faqs/:id',
  authorize('admin'),
  validateRequest(updateCmsFaqSchema),
  cmsController.updateCmsFaq,
)

cmsRouter.delete(
  '/admin/cms/faqs/:id',
  authorize('admin'),
  validateRequest(archiveCmsFaqSchema),
  cmsController.archiveCmsFaq,
)

cmsRouter.post(
  '/admin/cms/faqs/:id/restore',
  authorize('admin'),
  validateRequest(restoreResourceSchema),
  cmsController.restoreCmsFaq,
)

cmsRouter.get(
  '/admin/cms/settings',
  authorize('admin'),
  validateRequest(listCmsSettingsSchema),
  cmsController.listCmsSettings,
)

cmsRouter.get(
  '/admin/cms/settings/:id',
  authorize('admin'),
  validateRequest(getCmsSettingSchema),
  cmsController.getCmsSetting,
)

cmsRouter.post(
  '/admin/cms/settings',
  authorize('admin'),
  validateRequest(createCmsSettingSchema),
  cmsController.createCmsSetting,
)

cmsRouter.patch(
  '/admin/cms/settings/:id',
  authorize('admin'),
  validateRequest(updateCmsSettingSchema),
  cmsController.updateCmsSetting,
)

cmsRouter.delete(
  '/admin/cms/settings/:id',
  authorize('admin'),
  validateRequest(archiveCmsSettingSchema),
  cmsController.archiveCmsSetting,
)

cmsRouter.get(
  '/public/gallery',
  authorize('public'),
  validateRequest(listPublicGallerySchema),
  cmsController.listPublicGallery,
)

cmsRouter.get(
  '/public/notices',
  authorize('public'),
  validateRequest(listPublicNoticesSchema),
  cmsController.listPublicNotices,
)

cmsRouter.get(
  '/public/events',
  authorize('public'),
  validateRequest(listPublicEventsSchema),
  cmsController.listPublicEvents,
)

cmsRouter.get(
  '/public/faqs',
  authorize('public'),
  validateRequest(listPublicFaqsSchema),
  cmsController.listPublicFaqs,
)

cmsRouter.get(
  '/public/settings',
  authorize('public'),
  validateRequest(listPublicSettingsSchema),
  cmsController.listPublicSettings,
)

cmsRouter.get(
  '/public/home',
  authorize('public'),
  validateRequest(readPublicHomeSchema),
  cmsController.readPublicHome,
)

cmsRouter.get(
  '/public/pages/:slug',
  authorize('public'),
  validateRequest(readPublicPageSchema),
  cmsController.readPublicPage,
)

cmsRouter.post(
  '/admin/media',
  limiter(10),
  authorize('admin'),
  parseMediaUpload,
  validateRequest(uploadMediaSchema),
  cmsController.uploadMedia,
)

cmsRouter.get(
  '/admin/media',
  authorize('admin'),
  validateRequest(listMediaSchema),
  cmsController.listMedia,
)

cmsRouter.get(
  '/admin/media/catalog',
  authorize('admin'),
  validateRequest(mediaCatalogSchema),
  cmsController.listMediaCatalog,
)

cmsRouter.delete(
  '/admin/media/:id',
  authorize('admin'),
  validateRequest(archiveMediaSchema),
  cmsController.archiveMedia,
)

cmsRouter.post(
  '/public/enquiries',
  limiter(5),
  authorize('public'),
  validateRequest(submitEnquirySchema),
  cmsController.submitEnquiry,
)

cmsRouter.get('/public/enquiries/recovery', limiter(30), authorize('public'),
  validateRequest(recoverEnquirySchema), cmsController.recoverEnquiry)

cmsRouter.get(
  '/admin/enquiries',
  authorize('admin'),
  validateRequest(listEnquiriesSchema),
  cmsController.listEnquiries,
)

cmsRouter.get(
  '/admin/audit-logs',
  authorize('admin'),
  validateRequest(listAuditLogsSchema),
  cmsController.listAuditLogs,
)

cmsRouter.get(
  '/admin/dashboard',
  authorize('admin'),
  validateRequest(readAdminDashboardSchema),
  cmsController.readAdminDashboard,
)
