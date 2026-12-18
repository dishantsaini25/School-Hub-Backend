import { model } from '../utils/schema.util.js'
import { date } from '../validators/common.validator.js'

export const AcademicSession = model(
  'AcademicSession',
  {
    name: String,
    startDate: {
      type: String,
      validate: {
        validator: (value) => date.safeParse(value).success,
        message: 'Start date must be a valid ISO calendar date',
      },
    },
    endDate: {
      type: String,
      validate: [
        {
          validator: (value) => date.safeParse(value).success,
          message: 'End date must be a valid ISO calendar date',
        },
        {
          validator: function (value) {
            const startDateIsValid = date.safeParse(this.startDate).success
            const endDateIsValid = date.safeParse(value).success
            return !startDateIsValid || !endDateIsValid || value > this.startDate
          },
          message: 'End date must be later than start date',
        },
      ],
    },
    isCurrent: Boolean,
  },
  ['name'],
  [
    [
      // Only active current sessions compete for this key. Historical sessions can coexist.
      { isCurrent: 1 },
      {
        unique: true,
        partialFilterExpression: { isCurrent: true, archived: false },
      },
    ],
  ],
)
