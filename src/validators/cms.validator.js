import { z } from 'zod'
import { date, id, long, pages, reason, text } from './common.validator.js'
import { email } from './identity.validator.js'

const content = { title: text, body: long, status: z.enum(['draft', 'published']) }
export const publicPageSlug = z.string().regex(/^[a-z0-9-]{1,60}$/)
const pageFields = { ...content, slug: publicPageSlug }
const imageFields = { ...content, imageId: id }
const eventFields = { ...content, date }

export const listCmsPagesSchema = {
  body: z.strictObject({}),
  query: z.strictObject(pages),
}

export const getCmsPageSchema = {
  body: z.strictObject({}),
  query: z.strictObject({}),
}

export const createCmsPageSchema = {
  body: z.strictObject(pageFields),
  query: z.strictObject({}),
}

export const updateCmsPageSchema = {
  body: z.strictObject(z.object(pageFields).partial().shape),
  query: z.strictObject({}),
}

export const archiveCmsPageSchema = {
  body: z.strictObject(reason),
  query: z.strictObject({}),
}

export const listCmsHeroesSchema = {
  body: z.strictObject({}),
  query: z.strictObject(pages),
}

export const getCmsHeroSchema = {
  body: z.strictObject({}),
  query: z.strictObject({}),
}

export const createCmsHeroSchema = {
  body: z.strictObject(imageFields),
  query: z.strictObject({}),
}

export const updateCmsHeroSchema = {
  body: z.strictObject(z.object(imageFields).partial().shape),
  query: z.strictObject({}),
}

export const archiveCmsHeroSchema = {
  body: z.strictObject(reason),
  query: z.strictObject({}),
}

export const listCmsGalleryItemsSchema = {
  body: z.strictObject({}),
  query: z.strictObject(pages),
}

export const getCmsGalleryItemSchema = {
  body: z.strictObject({}),
  query: z.strictObject({}),
}

export const createCmsGalleryItemSchema = {
  body: z.strictObject(imageFields),
  query: z.strictObject({}),
}

export const updateCmsGalleryItemSchema = {
  body: z.strictObject(z.object(imageFields).partial().shape),
  query: z.strictObject({}),
}

export const archiveCmsGalleryItemSchema = {
  body: z.strictObject(reason),
  query: z.strictObject({}),
}

export const listCmsNoticesSchema = {
  body: z.strictObject({}),
  query: z.strictObject(pages),
}

export const getCmsNoticeSchema = {
  body: z.strictObject({}),
  query: z.strictObject({}),
}

export const createCmsNoticeSchema = {
  body: z.strictObject(content),
  query: z.strictObject({}),
}

export const updateCmsNoticeSchema = {
  body: z.strictObject(z.object(content).partial().shape),
  query: z.strictObject({}),
}

export const archiveCmsNoticeSchema = {
  body: z.strictObject(reason),
  query: z.strictObject({}),
}

export const listCmsEventsSchema = {
  body: z.strictObject({}),
  query: z.strictObject(pages),
}

export const getCmsEventSchema = {
  body: z.strictObject({}),
  query: z.strictObject({}),
}

export const createCmsEventSchema = {
  body: z.strictObject(eventFields),
  query: z.strictObject({}),
}

export const updateCmsEventSchema = {
  body: z.strictObject(z.object(eventFields).partial().shape),
  query: z.strictObject({}),
}

export const archiveCmsEventSchema = {
  body: z.strictObject(reason),
  query: z.strictObject({}),
}

export const listCmsFaqsSchema = {
  body: z.strictObject({}),
  query: z.strictObject(pages),
}

export const getCmsFaqSchema = {
  body: z.strictObject({}),
  query: z.strictObject({}),
}

export const createCmsFaqSchema = {
  body: z.strictObject(content),
  query: z.strictObject({}),
}

export const updateCmsFaqSchema = {
  body: z.strictObject(z.object(content).partial().shape),
  query: z.strictObject({}),
}

export const archiveCmsFaqSchema = {
  body: z.strictObject(reason),
  query: z.strictObject({}),
}

export const listCmsSettingsSchema = {
  body: z.strictObject({}),
  query: z.strictObject(pages),
}

export const getCmsSettingSchema = {
  body: z.strictObject({}),
  query: z.strictObject({}),
}

export const createCmsSettingSchema = {
  body: z.strictObject(content),
  query: z.strictObject({}),
}

export const updateCmsSettingSchema = {
  body: z.strictObject(z.object(content).partial().shape),
  query: z.strictObject({}),
}

export const archiveCmsSettingSchema = {
  body: z.strictObject(reason),
  query: z.strictObject({}),
}

const publicReadSchema = () => ({
  body: z.strictObject({}),
  query: z.strictObject({}),
})

export const listPublicGallerySchema = publicReadSchema()
export const listPublicNoticesSchema = publicReadSchema()
export const listPublicEventsSchema = publicReadSchema()
export const listPublicFaqsSchema = publicReadSchema()
export const listPublicSettingsSchema = publicReadSchema()
export const readPublicHomeSchema = publicReadSchema()
export const readPublicPageSchema = publicReadSchema()

export const uploadMediaSchema = publicReadSchema()
export const listMediaSchema = publicReadSchema()

export const archiveMediaSchema = {
  body: z.strictObject(reason),
  query: z.strictObject({}),
}

export const submitEnquirySchema = {
  body: z.strictObject({ name: text, email, message: long }),
  query: z.strictObject({}),
}

export const listEnquiriesSchema = {
  body: z.strictObject({}),
  query: z.strictObject(pages),
}

export const listAuditLogsSchema = {
  body: z.strictObject({}),
  query: z.strictObject(pages),
}

export const readAdminDashboardSchema = publicReadSchema()
