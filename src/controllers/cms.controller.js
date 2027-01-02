import * as adminReadService from '../services/adminRead.service.js'
import * as cmsService from '../services/cms.service.js'
import * as enquiryService from '../services/enquiry.service.js'
import * as mediaService from '../services/media.service.js'
import * as publicContentService from '../services/publicContent.service.js'
import { publicPageSlug } from '../validators/cms.validator.js'
import { requestContext } from '../utils/context.util.js'
import { applyEffects, sendList, sendSuccess } from '../utils/response.util.js'

export async function listCmsPages(req, res) {
  const input = requestContext(req, res)
  return sendList(res, 200, await cmsService.listCmsPages(input))
}

export async function getCmsPage(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await cmsService.getCmsPage(input))
}

export async function createCmsPage(req, res) {
  const input = requestContext(req, res)
  const outcome = await cmsService.createCmsPage(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 201, outcome.data)
}

export async function updateCmsPage(req, res) {
  const input = requestContext(req, res)
  const outcome = await cmsService.updateCmsPage(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function archiveCmsPage(req, res) {
  const input = requestContext(req, res)
  const outcome = await cmsService.archiveCmsPage(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function listCmsHeroes(req, res) {
  const input = requestContext(req, res)
  return sendList(res, 200, await cmsService.listCmsHeroes(input))
}

export async function getCmsHero(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await cmsService.getCmsHero(input))
}

export async function createCmsHero(req, res) {
  const input = requestContext(req, res)
  const outcome = await cmsService.createCmsHero(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 201, outcome.data)
}

export async function updateCmsHero(req, res) {
  const input = requestContext(req, res)
  const outcome = await cmsService.updateCmsHero(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function archiveCmsHero(req, res) {
  const input = requestContext(req, res)
  const outcome = await cmsService.archiveCmsHero(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function listCmsGalleryItems(req, res) {
  const input = requestContext(req, res)
  return sendList(res, 200, await cmsService.listCmsGalleryItems(input))
}

export async function getCmsGalleryItem(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await cmsService.getCmsGalleryItem(input))
}

export async function createCmsGalleryItem(req, res) {
  const input = requestContext(req, res)
  const outcome = await cmsService.createCmsGalleryItem(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 201, outcome.data)
}

export async function updateCmsGalleryItem(req, res) {
  const input = requestContext(req, res)
  const outcome = await cmsService.updateCmsGalleryItem(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function archiveCmsGalleryItem(req, res) {
  const input = requestContext(req, res)
  const outcome = await cmsService.archiveCmsGalleryItem(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function listCmsNotices(req, res) {
  const input = requestContext(req, res)
  return sendList(res, 200, await cmsService.listCmsNotices(input))
}

export async function getCmsNotice(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await cmsService.getCmsNotice(input))
}

export async function createCmsNotice(req, res) {
  const input = requestContext(req, res)
  const outcome = await cmsService.createCmsNotice(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 201, outcome.data)
}

export async function updateCmsNotice(req, res) {
  const input = requestContext(req, res)
  const outcome = await cmsService.updateCmsNotice(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function archiveCmsNotice(req, res) {
  const input = requestContext(req, res)
  const outcome = await cmsService.archiveCmsNotice(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function listCmsEvents(req, res) {
  const input = requestContext(req, res)
  return sendList(res, 200, await cmsService.listCmsEvents(input))
}

export async function getCmsEvent(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await cmsService.getCmsEvent(input))
}

export async function createCmsEvent(req, res) {
  const input = requestContext(req, res)
  const outcome = await cmsService.createCmsEvent(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 201, outcome.data)
}

export async function updateCmsEvent(req, res) {
  const input = requestContext(req, res)
  const outcome = await cmsService.updateCmsEvent(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function archiveCmsEvent(req, res) {
  const input = requestContext(req, res)
  const outcome = await cmsService.archiveCmsEvent(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function listCmsFaqs(req, res) {
  const input = requestContext(req, res)
  return sendList(res, 200, await cmsService.listCmsFaqs(input))
}

export async function getCmsFaq(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await cmsService.getCmsFaq(input))
}

export async function createCmsFaq(req, res) {
  const input = requestContext(req, res)
  const outcome = await cmsService.createCmsFaq(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 201, outcome.data)
}

export async function updateCmsFaq(req, res) {
  const input = requestContext(req, res)
  const outcome = await cmsService.updateCmsFaq(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function archiveCmsFaq(req, res) {
  const input = requestContext(req, res)
  const outcome = await cmsService.archiveCmsFaq(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function listCmsSettings(req, res) {
  const input = requestContext(req, res)
  return sendList(res, 200, await cmsService.listCmsSettings(input))
}

export async function getCmsSetting(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await cmsService.getCmsSetting(input))
}

export async function createCmsSetting(req, res) {
  const input = requestContext(req, res)
  const outcome = await cmsService.createCmsSetting(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 201, outcome.data)
}

export async function updateCmsSetting(req, res) {
  const input = requestContext(req, res)
  const outcome = await cmsService.updateCmsSetting(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function archiveCmsSetting(req, res) {
  const input = requestContext(req, res)
  const outcome = await cmsService.archiveCmsSetting(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function listPublicGallery(req, res) {
  return sendSuccess(res, 200, await publicContentService.listPublicGallery())
}

export async function listPublicNotices(req, res) {
  return sendSuccess(res, 200, await publicContentService.listPublicNotices())
}

export async function listPublicEvents(req, res) {
  return sendSuccess(res, 200, await publicContentService.listPublicEvents())
}

export async function listPublicFaqs(req, res) {
  return sendSuccess(res, 200, await publicContentService.listPublicFaqs())
}

export async function listPublicSettings(req, res) {
  return sendSuccess(res, 200, await publicContentService.listPublicSettings())
}

export async function readPublicHome(req, res) {
  return sendSuccess(res, 200, await publicContentService.readPublicHome())
}

export async function readPublicPage(req, res) {
  const slug = publicPageSlug.parse(req.params.slug)
  return sendSuccess(res, 200, await publicContentService.readPublicPage({ slug }))
}

function legacyMediaResponse({ _id, url, publicId, archived, archiveReason, createdAt, updatedAt }) {
  return { _id, url, publicId, archived, archiveReason, createdAt, updatedAt }
}

export async function uploadMedia(req, res) {
  const { data } = await mediaService.uploadMedia(requestContext(req, res), res.locals.mediaFile)
  return sendSuccess(res, 201, legacyMediaResponse(data))
}

export async function listMedia(req, res) {
  const rows = await mediaService.listMedia()
  return sendSuccess(res, 200, rows.map(legacyMediaResponse))
}

export async function archiveMedia(req, res) {
  const { data } = await mediaService.archiveMedia(requestContext(req, res))
  return sendSuccess(res, 200, legacyMediaResponse(data))
}

export async function submitEnquiry(req, res) {
  const { data } = await enquiryService.submitEnquiry(requestContext(req, res, { enquiry: true }))
  return sendSuccess(res, data.created ? 201 : 200, { ticketId: data.ticketId })
}

export async function recoverEnquiry(req, res) {
  const data = await enquiryService.recoverEnquiry(requestContext(req, res, { enquiry: true }))
  return sendSuccess(res, 200, data)
}

export async function listEnquiries(req, res) {
  const data = await enquiryService.listEnquiries(requestContext(req, res))
  return sendList(res, 200, data)
}

export async function listAuditLogs(req, res) {
  const data = await adminReadService.listAuditLogs(requestContext(req, res))
  return sendList(res, 200, data)
}

export async function readAdminDashboard(req, res) {
  return sendSuccess(res, 200, await adminReadService.readAdminDashboard())
}

export async function restoreCmsPage(req, res) {
  const { data } = await cmsService.restoreCmsPage(requestContext(req, res))
  return sendSuccess(res, 200, data)
}

export async function restoreCmsHero(req, res) {
  const { data } = await cmsService.restoreCmsHero(requestContext(req, res))
  return sendSuccess(res, 200, data)
}

export async function restoreCmsGalleryItem(req, res) {
  const { data } = await cmsService.restoreCmsGalleryItem(requestContext(req, res))
  return sendSuccess(res, 200, data)
}

export async function restoreCmsNotice(req, res) {
  const { data } = await cmsService.restoreCmsNotice(requestContext(req, res))
  return sendSuccess(res, 200, data)
}

export async function restoreCmsEvent(req, res) {
  const { data } = await cmsService.restoreCmsEvent(requestContext(req, res))
  return sendSuccess(res, 200, data)
}

export async function restoreCmsFaq(req, res) {
  const { data } = await cmsService.restoreCmsFaq(requestContext(req, res))
  return sendSuccess(res, 200, data)
}

export async function listMediaCatalog(req, res) {
  return sendList(res, 200, await mediaService.listMediaCatalog(requestContext(req, res)))
}
